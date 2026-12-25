import { describe, expect, it } from 'vitest'
import { STAGING_X, placeAt } from './xwm'

describe('the window manager’s places on a display of more pixels than the page', () => {
  it('tells every place from its neighbours at scale 1.5, however the browser rounds the half pixel', () => {
    for (let at = STAGING_X; at < STAGING_X + 400; at++) {
      const exact = at * 1.5
      for (const x of [Math.floor(exact), Math.round(exact), Math.ceil(exact)]) expect(placeAt(x, 1.5)).toBe(at)
    }
  })

})
