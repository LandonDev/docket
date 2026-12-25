import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ClientRequest } from '@shared/contract'
import type { Capability, Principal } from '@shared/capabilities'
import { FenceError, fenceRequest } from './fence'
import { FILE_INDEX } from '../findIndex'
import { OWNER_READ_METHODS, ownerCaller, ownerHolds, ownerReader, ownerSecret } from './ownerReads'

let dir: string
let root: string
let home: string
let data: string
let history: string
const file = (path: string, body = 'x'): string => (mkdirSync(dirname(path), { recursive: true }), writeFileSync(path, body), path)

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'tc-owner-reads-'))
  root = join(dir, 'repo')
  home = join(dir, 'home')
  data = join(dir, 'docket-data')
  history = join(data, 'computer', 'history')
  file(join(root, 'a.ts'))
  file(join(home, '.ssh', 'id_ed25519'))
  file(join(home, '.config', 'gh', 'hosts.yml'))
  file(join(home, 'notes.md'))
  file(join(data, 'docket.db'))
  file(join(data, 'environment.json'))
  file(join(data, 'harness', 'claude-config', 'ws-1', '.credentials.json'))
  file(join(data, 'harness', 'claude-config', 'ws-1', 'projects', 'p', 'memory', 'MEMORY.md'))
  file(join(history, 't1', 'steps', '1.jpg'))
  file(join(dir, 'shot.png'))
  file(join(dir, 'claude-999', 'proj', 'sess', 'tasks', 'b1.output'))
  file(join(dir, 'proof', '.env.local'))
  symlinkSync(join(home, '.ssh', 'id_ed25519'), join(dir, 'innocent.txt'))
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const key = (caps: Capability[], audience: 'client' | 'mcp' = 'client'): Principal => ({ kind: 'remote', keyId: 'k', name: 'k', audience, caps })
const req = (method: string, params: unknown): ClientRequest => ({ id: '1', method, params }) as ClientRequest
/** The listener's fence as index.ts calls it for this principal. */
const fence = (principal: Principal, r: ClientRequest): void =>
  fenceRequest(r, [root], [], [history], 'env_self', ownerReader(principal) ? { methods: OWNER_READ_METHODS, secret: (real) => ownerSecret(real, { home, dataDir: data }) } : undefined)
const codeOf = (fn: () => void): string | null => {
  try {
    fn()
    return null
  } catch (err) {
    expect(err).toBeInstanceOf(FenceError)
    return (err as FenceError).code
  }
}

describe('ownerReader', () => {
  it('is the loopback socket and a client key with admin, never a device, pending or mcp key', () => {
    expect(ownerReader({ kind: 'local' })).toBe(true)
    expect(ownerReader(key(['read', 'admin']))).toBe(true)
    expect(ownerReader(key(['read', 'operate', 'approve']))).toBe(false)
    expect(ownerReader(key(['read']))).toBe(false)
    expect(ownerReader(key(['read', 'admin'], 'mcp'))).toBe(false)
    expect(ownerReader(key(['read', 'admin', 'device']))).toBe(false)
    expect(ownerReader(key(['read', 'admin', 'pending']))).toBe(false)
    // One of his own computers reads as his desktop does; a given one does not, nor its mcp key.
    expect(ownerReader(key(['read', 'operate', 'approve', 'device', 'own']))).toBe(true)
    expect(ownerReader(key(['read', 'operate', 'approve', 'device']))).toBe(false)
    expect(ownerReader(key(['read', 'device', 'own'], 'mcp'))).toBe(false)
  })
})

describe('his own desktop reads what a thread names', () => {
  const admin = key(['read', 'admin'])
  const reader = key(['read', 'operate'])
  const mcp = key(['read', 'admin'], 'mcp')
  it('opens a screenshot under /tmp, a background task output and a memory file', () => {
    const memory = join(data, 'harness', 'claude-config', 'ws-1', 'projects', 'p', 'memory', 'MEMORY.md')
    const output = join(dir, 'claude-999', 'proj', 'sess', 'tasks', 'b1.output')
    for (const method of ['fs.readBase64', 'fs.readText', 'fs.readPreview', 'fs.digest']) {
      for (const path of [join(dir, 'shot.png'), output, memory, join(home, 'notes.md')]) {
        const params = method === 'fs.digest' ? { paths: [path] } : { path }
        expect(codeOf(() => fence(admin, req(method, params))), `${method} ${path}`).toBeNull()
      }
    }
    expect(codeOf(() => fence(admin, req('fs.statFiles', { paths: [join(root, 'a.ts'), join(dir, 'shot.png'), output] })))).toBeNull()
    expect(codeOf(() => fence(admin, req('fs.inspectPaths', { paths: [join(dir, 'gone.png')] })))).toBeNull()
  })
  it('keeps the roots for a key without admin and for an mcp key', () => {
    for (const principal of [reader, mcp, key(['read', 'admin', 'device'])])
      for (const path of [join(dir, 'shot.png'), join(data, 'harness', 'claude-config', 'ws-1', 'projects', 'p', 'memory', 'MEMORY.md')])
        expect(codeOf(() => fence(principal, req('fs.readText', { path })))).toBe('outside-roots')
    expect(codeOf(() => fence(reader, req('fs.readText', { path: join(root, 'a.ts') })))).toBeNull()
  })
  it('refuses a key, a sign-in or the app data with its own words, never naming the path', () => {
    for (const path of [
      join(home, '.ssh', 'id_ed25519'),
      join(home, '.config', 'gh', 'hosts.yml'),
      join(data, 'docket.db'),
      join(data, 'environment.json'),
      join(data, 'harness', 'claude-config', 'ws-1', '.credentials.json'),
      join(dir, 'proof', '.env.local'),
      // a link under /tmp to a key: judged by where it points
      join(dir, 'innocent.txt')
    ]) {
      let caught: unknown
      try {
        fence(admin, req('fs.readText', { path }))
      } catch (err) {
        caught = err
      }
      expect((caught as FenceError).code, path).toBe('secret')
      expect((caught as Error).message).toBe('forbidden: fs.readText names a key or sign-in')
      expect((caught as Error).message).not.toContain(dir)
    }
  })
  it('keeps the computer history denied and every write, listing, git and search inside the roots', () => {
    expect(codeOf(() => fence(admin, req('fs.readBase64', { path: join(history, 't1', 'steps', '1.jpg') })))).toBe('outside-roots')
    expect(codeOf(() => fence(admin, req('fs.writeText', { path: join(dir, 'shot.png'), content: '' })))).toBe('outside-roots')
    expect(codeOf(() => fence(admin, req('fs.listPath', { path: dir })))).toBe('outside-roots')
    expect(codeOf(() => fence(admin, req('fs.deletePath', { path: join(dir, 'shot.png') })))).toBe('outside-roots')
    expect(codeOf(() => fence(admin, req('git.log', { cwd: dir })))).toBe('outside-roots')
    expect(codeOf(() => fence(admin, req('search.project', { options: { cwd: dir } })))).toBe('outside-roots')
  })
  it('refuses the index of file names, which names paths no key may list, and a folder that holds it', () => {
    for (const path of [FILE_INDEX, dirname(FILE_INDEX), `${FILE_INDEX}.start.x`]) for (const method of ['fs.readBase64', 'fs.statFiles', 'fs.readPart']) expect(codeOf(() => fence(admin, req(method, method === 'fs.statFiles' ? { paths: [path] } : { path }))), `${method} ${path}`).toBe('secret')
    // Every other key keeps the roots, and the index is in none.
    for (const principal of [reader, mcp, key(['read', 'admin', 'device'])]) expect(codeOf(() => fence(principal, req('fs.readBase64', { path: FILE_INDEX })))).toBe('outside-roots')
    const rules = { home, dataDir: data, platform: 'linux' as const }
    expect([dirname(FILE_INDEX), dirname(dirname(FILE_INDEX)), '/'].map((d) => ownerHolds(d, rules))).toEqual([true, true, true])
    expect(ownerSecret(join(dirname(dirname(FILE_INDEX)), 'apt', 'x'), rules)).toBe(false)
  })
  it('refuses a whole batch that names a key among readable files', () => {
    expect(codeOf(() => fence(admin, req('fs.statFiles', { paths: [join(dir, 'shot.png'), join(home, '.ssh', 'id_ed25519')] })))).toBe('secret')
  })
})

describe('ownerSecret', () => {
  it('reads a key by its name anywhere, and the data folder but what threads wrote there', () => {
    const rules = { home, dataDir: data }
    expect(ownerSecret(join(dir, 'x', 'server.pem'), rules)).toBe(true)
    expect(ownerSecret(join(dir, 'x', '.netrc'), rules)).toBe(true)
    expect(ownerSecret(join(data, 'tls', 'key'), rules)).toBe(true)
    expect(ownerSecret(join(data, 'work-browser', 'Cookies'), rules)).toBe(true)
    expect(ownerSecret(join(data, 'attachments', 's1', 'a.png'), rules)).toBe(false)
    expect(ownerSecret(join(data, 'harness', 'codex', 'global', 'sessions', 'r.jsonl'), rules)).toBe(false)
    expect(ownerSecret(join(data, 'harness', 'codex', 'global', 'auth.json'), rules)).toBe(true)
    expect(ownerSecret(join(data, 'harness', 'muse', 'accounts.json'), rules)).toBe(true)
    expect(ownerSecret(join(dir, 'shot.png'), rules)).toBe(false)
  })
  it('is case-blind on a Mac and a Windows host', () => {
    expect(ownerSecret('/Users/l/.SSH/id', { home: '/Users/l', dataDir: '/Users/l/Library/Application Support/Docket', platform: 'darwin' })).toBe(true)
    expect(ownerSecret('/Users/l/library/application support/docket/docket.db', { home: '/Users/l', dataDir: '/Users/l/Library/Application Support/Docket', platform: 'darwin' })).toBe(true)
    expect(ownerSecret('C:\\Users\\l\\AppData\\Roaming\\Microsoft\\Credentials\\x', { home: 'C:\\Users\\l', dataDir: 'C:\\Users\\l\\AppData\\Local\\Docket', platform: 'win32' })).toBe(true)
    expect(ownerSecret('C:\\Users\\l\\Desktop\\shot.png', { home: 'C:\\Users\\l', dataDir: 'C:\\Users\\l\\AppData\\Local\\Docket', platform: 'win32' })).toBe(false)
  })
})

it('takes no local socket that proved nothing for his desktop (localCaller.ts)', () => {
  expect(ownerReader({ kind: 'local', socket: true })).toBe(false)
  expect(ownerReader({ kind: 'local', socket: true, ownWindow: true })).toBe(true)
  expect(ownerReader({ kind: 'local' })).toBe(true)
  expect(ownerCaller({ kind: 'local', caps: ['read', 'operate'], bare: true })).toBe(false)
  expect(ownerCaller({ kind: 'local', caps: ['read', 'operate', 'approve', 'admin'] })).toBe(true)
})
