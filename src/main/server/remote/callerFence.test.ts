import { describe, expect, it } from 'vitest'
import type { ClientRequest } from '@shared/contract'
import type { Capability, Principal } from '@shared/capabilities'
import { fenceCaller, type CallerFence } from './callerFence'
import { FenceError } from './fence'

/** The path fence as the listener runs it (server/index.ts), for a key over the fixed port. */
const BOX = 'env_BoxBoxBoxBoxBoxBoxBoxB'
const MAC = 'env_MacMacMacMacMacMacMacM'
const box: CallerFence = { roots: ['/srv/work'], attachmentRoots: [], denied: ['/srv/data/computer/history'], self: BOX, secret: () => false, projectCwd: () => undefined }
const key = (caps: Capability[], audience: 'client' | 'mcp' = 'client'): Principal => ({ kind: 'remote', keyId: 'k', name: 'K', audience, caps })
const DESKTOP = key(['read', 'operate', 'approve', 'admin'])
const VM = 'C:\\Users\\tcuser\\Purdue University\\RecWell - Documents\\Team RecWell\\Forms'
const MAC_FOLDER = '/Users/l/Library/CloudStorage/OneDrive-purdue.edu-RecWell/Forms'

describe("his window's Move to… on a form (F-form-move-fence)", () => {
  const move = (method: string, folder: object) => ({ id: '1', method, params: { workspaceId: 'w', formId: 'f', folder } }) as unknown as ClientRequest

  it('passes work.msforms.move and movePlan with a folder in the Windows VM or of another host: the handler matches it to a library by its words', () => {
    for (const method of ['work.msforms.move', 'work.msforms.movePlan'])
      for (const folder of [{ at: 'file', host: BOX, path: VM }, { at: 'file', host: MAC, path: MAC_FOLDER }])
        expect(() => fenceCaller(move(method, folder), DESKTOP, box), `${method} ${folder.path}`).not.toThrow()
  })

  it("keeps this host's own path outside the roots fenced for a key that is not his desktop", () => {
    for (const method of ['work.msforms.move', 'work.msforms.movePlan'])
      for (const caps of [['read'], ['read', 'operate']] as Capability[][])
        expect(() => fenceCaller(move(method, { at: 'file', host: BOX, path: '/etc' }), key(caps), box)).toThrow(FenceError)
  })
})

describe("his desktop's fs, git and search past the roots (F-default-allow.md row 10a)", () => {
  const home = '/home/dummy'
  const data = '/srv/dummy-data'
  const withHolds: CallerFence = {
    ...box,
    secret: (real) => real.startsWith(`${data}/`) || real === data || real.startsWith(`${home}/.ssh`),
    holds: (real) => [`${home}/.ssh`, data].some((inner) => inner === real || inner.startsWith(`${real}/`))
  }
  const req = (method: string, params: unknown) => ({ id: '1', method, params }) as unknown as ClientRequest
  const refused = (r: ClientRequest, who: Principal = DESKTOP): string | null => {
    try {
      fenceCaller(r, who, withHolds)
      return null
    } catch (err) {
      return (err as Error).message
    }
  }

  it('writes, lists, runs git and searches outside the roots', () => {
    for (const r of [
      req('fs.writeText', { path: '/tmp/notes/a.txt', content: 'x' }),
      req('fs.listPath', { path: '/tmp/notes' }),
      req('fs.copyPath', { from: '/tmp/notes/a.txt', destParent: '/tmp/other' }),
      req('git.log', { cwd: '/tmp/repo' }),
      req('search.project', { options: { cwd: '/tmp/repo', query: 'q' } })
    ] as const)
      expect(refused(r), r.method).toBeNull()
  })

  it("is still refused a key, a sign-in, the app's data, a path with `..`, and a search, listing, copy or move of a folder that holds one", () => {
    expect(refused(req('fs.writeText', { path: `${home}/.ssh/authorized_keys`, content: 'x' }))).toMatch(/names a key or sign-in/)
    expect(refused(req('fs.writeText', { path: '/tmp/link/../x.txt', content: 'x' }))).toMatch(/outside app-managed roots/)
    for (const r of [req('search.project', { options: { cwd: home, query: 'q' } }), req('fs.copyPath', { from: home, destParent: '/tmp/out' }), req('fs.movePath', { from: '/srv', destParent: '/tmp/out' }), req('fs.projectFiles', { cwd: home })] as const)
      expect(refused(r), r.method).toMatch(/names a key or sign-in/)
    expect(refused(req('fs.writeText', { path: '/srv/data/computer/history/x', content: 'x' }))).toMatch(/outside app-managed roots/)
  })

  it('gives a read or operate key nothing more', () => {
    for (const caps of [['read'], ['read', 'operate', 'approve']] as Capability[][])
      expect(refused(req('fs.writeText', { path: '/tmp/notes/a.txt', content: 'x' }), key(caps))).toMatch(/outside app-managed roots/)
  })
})
