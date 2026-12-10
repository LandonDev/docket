import { describe, expect, it } from 'vitest'
import { mergeAppearance, parseAppearance, UNSTAMPED_AT, type Appearance } from './appearanceSync'

describe('mergeAppearance', () => {
  it('takes each newer field and keeps the rest', () => {
    const mine: Appearance = { code: { value: 'dark', at: 10 }, favorites: { value: ['a'], at: 30 } }
    const theirs: Appearance = { code: { value: 'light', at: 20 }, favorites: { value: ['b'], at: 5 }, work: { value: 'system', at: 7 } }
    const { appearance, changed } = mergeAppearance(mine, theirs)
    expect(appearance).toEqual({ code: { value: 'light', at: 20 }, favorites: { value: ['a'], at: 30 }, work: { value: 'system', at: 7 } })
    expect(changed.sort()).toEqual(['code', 'work'])
  })

  it('keeps what it holds on a tie, so the first unstamped record to arrive stands', () => {
    const mine: Appearance = { code: { value: 'dark', at: UNSTAMPED_AT } }
    const { appearance, changed } = mergeAppearance(mine, { code: { value: 'light', at: UNSTAMPED_AT } })
    expect(appearance.code?.value).toBe('dark')
    expect(changed).toEqual([])
  })

  it('lets any stamped choice beat an unstamped one', () => {
    const { appearance } = mergeAppearance({ code: { value: 'dark', at: UNSTAMPED_AT } }, { code: { value: 'light', at: 2 } })
    expect(appearance.code?.value).toBe('light')
  })
})

describe('parseAppearance', () => {
  it('drops a field that does not parse and keeps the others', () => {
    expect(parseAppearance({ code: { value: 'neon', at: 1 }, work: { value: 'light', at: 2 }, defaultModels: { value: { claude: 'x' }, at: 3 } })).toEqual({
      work: { value: 'light', at: 2 },
      defaultModels: { value: { claude: 'x' }, at: 3 }
    })
  })

  it('reads nothing from junk', () => {
    expect(parseAppearance(null)).toEqual({})
    expect(parseAppearance('x')).toEqual({})
  })
})
