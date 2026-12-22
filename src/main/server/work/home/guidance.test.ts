import { describe, expect, it, vi } from 'vitest'
import type { WorkspaceMeta } from '@shared/domain'
import type { WorkDeps } from '../ctx'
import type { AskedLinks } from '../repoOpen'
import { StandInGuidance } from './guidance'
import type { StandIns } from './standIn'

/** The house rules of a job whose home is another computer, in threads whose turn is running: a link he removed there ends them. */

vi.mock('../../jobAuthority', () => ({ jobName: () => 'Home' }))

const job = { id: 'job', name: 'Purdue', kind: 'work', home: 'box' } as WorkspaceMeta

function rig() {
  const state = { rules: ['Sign as Sam.'], linked: true, answers: true }
  const links = vi.fn(async () => {
    if (!state.answers) throw new Error('out of reach')
    return state.linked ? [{ id: 'l1' }] : []
  })
  const whisper = vi.fn(async (..._: unknown[]) => true)
  const guidance = new StandInGuidance(
    { homeRoute: { link: () => ({ id: 'box' }) }, store: { getSession: () => ({ status: 'running' }) }, registry: { whisperLive: whisper }, log: () => {} } as unknown as WorkDeps,
    { read: async () => ({ rules: [...state.rules] }) } as unknown as StandIns,
    () => [job],
    // As JobRepos.stands asks: once a job in one pass.
    async (_id, _job, asked: AskedLinks = new Map()) => {
      const answer = asked.get(job.id) ?? (links() as never)
      asked.set(job.id, answer)
      return (await answer).length > 0
    }
  )
  const pass = async (): Promise<void> => {
    guidance.changed('box')
    await new Promise((r) => setTimeout(r, 5))
  }
  return { state, links, whisper, guidance, pass }
}

describe('house rules in a running turn', () => {
  it('asks a job once for all its running threads, and tells each of a changed rule', async () => {
    const { state, links, whisper, guidance, pass } = rig()
    try {
      for (const id of ['a', 'b']) expect(await guidance.prepare(id, 'Go on.', false)).toContain('Sign as Sam.')
      links.mockClear()
      state.rules = ['Sign as Dana.']
      await pass()
      expect(links).toHaveBeenCalledOnce()
      expect(whisper.mock.calls.map(([id]) => id)).toEqual(['a', 'b'])
    } finally {
      guidance.close()
    }
  })

  it('tells a thread nothing more once its link is gone, and nothing while its home does not say', async () => {
    const { state, whisper, guidance, pass } = rig()
    try {
      await guidance.prepare('a', 'Go on.', false)
      state.rules = ['Sign as Dana.']
      state.answers = false
      await pass()
      expect(whisper).not.toHaveBeenCalled()
      state.answers = true
      state.linked = false
      await pass()
      expect(whisper).not.toHaveBeenCalled()
      expect(await guidance.prepare('a', 'Go on.', false)).toBe('Go on.')
      // The watch ended with the link: a later change is not asked about.
      state.linked = true
      await pass()
      expect(whisper).not.toHaveBeenCalled()
    } finally {
      guidance.close()
    }
  })
})
