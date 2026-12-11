import { describe, expect, it } from 'vitest'
import { tiersFor } from 'aliax-core'
import { codexBucketKey, codexBucketOf, codexModelName, codexScopedLabels, limitModelName } from './codexBuckets'
import { limitName, limitOutWords } from './limitResume'

describe('a Codex model\'s own bucket, as a line names it', () => {
  it('folds a name, an id and a model id to one key, as aliax-core does', () => {
    expect(['GPT-6.3-Astra', 'gpt_6_3_astra', 'gpt-6.3-astra', 'GPT-6.3 Astra'].map(codexBucketKey)).toEqual(Array(4).fill('gpt-6-3-astra'))
    // The local twin lists what core's tiersFor adds before it has seen any bucket.
    expect(tiersFor('codex', 'gpt-6.3-astra')).toEqual(['5h', 'week', ...codexScopedLabels('gpt-6.3-astra')])
  })

  it('takes a label apart, and leaves every other label alone', () => {
    expect(codexBucketOf('gpt-6-3-astra:week')).toEqual({ key: 'gpt-6-3-astra', span: 'week' })
    for (const label of ['week', '5h', 'Weekly', 'Fable', 'Credits', 'other models']) expect(codexBucketOf(label)).toBeNull()
  })

  it('names the model by the catalog, else as OpenAI writes its names', () => {
    expect(codexModelName('gpt-6-2-astra')).toBe('GPT-6.2 Astra')
    expect(codexModelName('gpt-9-4-nova')).toBe('GPT-9.4 Nova')
    expect(codexModelName('premium')).toBe('premium')
  })

  it('a limit on the bucket reads as the model, with or without its span; other providers\' names stand', () => {
    expect(limitModelName('gpt-6-3-astra:week')).toBe('GPT-6.3 Astra')
    expect(limitModelName('gpt-6-3-astra')).toBe('GPT-6.3 Astra')
    expect(limitModelName('Fable')).toBe('Fable')
    expect(limitModelName('Gemini Pro')).toBe('Gemini Pro')
    expect(limitName({ model: 'gpt-6-3-astra:5h' })).toBe('GPT-6.3 Astra')
    expect(limitOutWords(limitName({ model: 'gpt-6-3-astra:5h' }))).toBe('GPT-6.3 Astra is out')
  })
})
