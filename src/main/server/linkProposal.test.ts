import { describe, expect, it, vi } from 'vitest'
import type { LinkRows } from '@shared/contract-crosshost'
import type { SessionMeta } from '@shared/events'
import { ProposalArgs } from '@shared/linkProposal'
import { bridgeFor } from '../../../scripts/app-mcp-bridge.mjs'
import { canPropose, proposalWords, resolveProposal } from './linkProposal'
import { appLinksPropose, setAppFleet, setAppToolsRegistry, workBridgeRefusal } from './apptools'

vi.mock('./drivers', () => ({ BUILT_IN_DRIVERS: {} }))

const home: LinkRows = {
  host: 'box', links: [],
  workspaces: [
    { id: 'a', name: 'Site', linkId: 'L', path: '/repo', githubRepo: 'me/frontend' },
    { id: 'b', name: 'App', path: '/app' },
    { id: 'j', name: 'Research', sector: 'lab', path: '', kind: 'work' },
    { id: 'k', name: 'Reading', sector: 'books', path: '', kind: 'work' }
  ]
}
const far: LinkRows = {
  host: 'mac', links: [],
  workspaces: [
    { id: 'copy', name: 'Web', path: '/mac/web', linkId: 'L' },
    { id: 'q', name: 'Docs', path: '/mac/docs' },
    { id: 'standin', name: 'Study', path: '', kind: 'work', sector: 'lab', home: 'box' }
  ]
}

it('collapses aliases, paths, keys and stand-ins and expands rest once per unassigned repo', () => {
  const pairs = ['Site', 'web', 'code:L', '/mac/web', 'FRONT-end'].map(repo => ({ repo, job: 'Study' }))
  const answer = resolveProposal({ pairs, rest: 'books' }, [home, far], [])
  expect(answer.rows.map(r => [r.repo.key, r.repo.name, r.job.name, r.job.host])).toEqual([
    ['code:L', 'Site', 'Research', 'box'], ['code:box:b', 'App', 'Reading', 'box'], ['code:mac:q', 'Docs', 'Reading', 'box']
  ])
  expect(answer.unresolved).toEqual([])
  expect(proposalWords(answer)).toContain('Site → Research')
  expect(proposalWords(answer)).toContain('Review and link on a computer.')
})

it('marks existing grants and excludes ambiguous repos and unknown jobs from rest', () => {
  const linked = { ...home, links: [{ codeHost: 'mac', codeWorkspaceId: 'copy', codeLinkId: 'L', workHost: 'box', workWorkspaceId: 'j' }] } as LinkRows
  const extra = { ...far, workspaces: [...far.workspaces, { id: 'd', name: 'Docs', path: '/other' }] }
  const pairs = [{ repo: 'Site', job: 'lab' }, { repo: 'Docs', job: 'lab' }, { repo: 'App', job: 'missing' }, { repo: 'none', job: 'lab' }]
  const answer = resolveProposal({ pairs, rest: 'books' }, [linked, extra], ['PC'])
  expect(answer.rows).toMatchObject([{ linked: true }])
  expect(answer.unresolved).toHaveLength(3)
  expect(proposalWords(answer)).toContain('Could not check PC.')
  expect(resolveProposal({ pairs: [], rest: 'books' }, [linked, far], []).rows.map(r => r.repo.name)).toEqual(['App', 'Docs'])
  expect(ProposalArgs.safeParse({ pairs: [{ repo: 'a\nb', job: 'lab' }] }).success).toBe(false)
})

it('keeps a known link out of rest until the home reports it gone', () => {
  const cached = { ...home, links: [{ workHost: 'mac', codeHost: 'box', codeWorkspaceId: 'a' }] } as LinkRows
  const args = { pairs: [], rest: 'books' }
  expect(resolveProposal(args, [cached], ['Mac']).rows.map(r => r.repo.name)).toEqual(['App'])
  expect(resolveProposal(args, [cached, far], []).rows.map(r => r.repo.name)).toContain('Site')
})

describe('the host checks every proposal', () => {
  it.each([
    { scope: 'work' }, { scope: 'work', isMaster: true }, { linkFrom: { by: 'thread' } },
    { linkFrom: { by: 'owner' } }, { linkFrom: { by: 'thread', projectSector: 'lab' } },
    { projectPress: true }, { openedRepo: {} }, { farStarter: 'project' }
  ])('refuses %j before reading rows', async stamp => {
    const caller = { id: 'me', ...stamp } as SessionMeta
    setAppToolsRegistry({ get: () => caller } as never)
    expect(canPropose(caller)).toBe(false)
    expect(workBridgeRefusal('app.linksPropose', { sessionId: 'me' }, () => caller)).toMatch(/^refused/)
    expect(await appLinksPropose('me', { pairs: [], rest: 'lab' })).toMatch(/^refused/)
  })

  it('appends a host notice only while still allowed, including for an unfenced master', async () => {
    const caller = { id: 'me', isMaster: true } as SessionMeta
    const append = vi.fn()
    setAppToolsRegistry({ get: () => caller, append } as never)
    setAppFleet({ ownsComputer: () => true, proposalRows: async () => ({ hosts: [home], missed: [] }) } as never)
    const args = { pairs: [{ repo: 'frontend', job: 'lab' }] }
    try {
      expect(await appLinksPropose('me', args)).toContain('Site → Research')
      expect(append).toHaveBeenCalledWith('me', expect.objectContaining({ type: 'notice', kind: 'links' }))
      const during = appLinksPropose('me', args)
      caller.projectPress = true
      expect(await during).toMatch(/^refused/)
      expect(append).toHaveBeenCalledTimes(1)
    } finally { setAppFleet(null) }
  })

  it('lists only with the explicit bridge flag and keeps the calling session', async () => {
    const send = vi.fn().mockResolvedValue('ok')
    for (const [scope, flag, offered] of [['work', '1', false], ['marked', '1', false], ['', '', false], ['', '1', true]] as const) {
      const { reply } = bridgeFor({ TEMP_CODE_SESSION: 'me', TEMP_CODE_SCOPE: scope, TEMP_CODE_LINKS_PROPOSE: flag }, send, undefined)
      const result = await reply({ id: 1, method: 'tools/list' })
      expect(result.result.tools.some((t: { name: string }) => t.name === 'links_propose')).toBe(offered)
      if (offered) await reply({ id: 2, method: 'tools/call', params: { name: 'links_propose', arguments: { pairs: [], rest: 'lab' } } })
    }
    expect(send).toHaveBeenCalledWith('app.linksPropose', expect.objectContaining({ sessionId: 'me', rest: 'lab' }), expect.any(Number))
  })
})
