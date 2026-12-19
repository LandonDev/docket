import { parseForward } from '@shared/forward'
import { afterEach, describe, expect, it } from 'vitest'
import { registerDraftField, takeComposerDraft, type ComposerDraft } from '../../../lib/composerDrafts'
import { tellMaster } from './tell'

const textOf = (d: ComposerDraft | undefined): string => (d?.segments ?? []).map((s) => ('text' in s ? s.text : '')).join('')

describe('Tell the master', () => {
  afterEach(() => void takeComposerDraft('m1'))
  it('puts her answer in the master\'s kept draft as a quote, sending nothing', () => {
    tellMaster('m1', 'Build the log is on review round 2.')
    const parsed = parseForward(textOf(takeComposerDraft('m1')))
    expect(parsed?.quote).toBe('Build the log is on review round 2.')
    expect(parsed?.from.title).toBe('Sister')
    expect(parsed?.words).toBe('')
  })
  it('goes after what he had typed in a field on screen', () => {
    let held: ComposerDraft = { segments: [{ text: 'Hold the publish.' }], attachments: [] }
    const off = registerDraftField('m1', { hasChips: () => false, take: () => held, restore: (d) => void (held = d) })
    tellMaster('m1', 'It needs you.')
    off()
    expect(textOf(held).startsWith('Hold the publish.\n\n')).toBe(true)
    expect(textOf(held)).toContain('It needs you.')
  })
})
