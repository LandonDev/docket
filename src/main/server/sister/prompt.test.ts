import { describe, expect, it } from 'vitest'
import { sisterPrompt } from './prompt'

describe('her prompt', () => {
  it('names the forms the window draws and the words for the master, and allows no picture or web link', () => {
    const p = sisterPrompt({ title: 'Publish the guide' })
    expect(p).toContain('```page fence of JSON')
    expect(p).toContain('```tell fence')
    expect(p).toContain('No pictures, no links to the web.')
  })
})
