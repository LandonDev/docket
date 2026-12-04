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
