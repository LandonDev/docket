import { describe, expect, it } from 'vitest'
import { videoRemoteOn, videoRemoteShown } from './settings'

describe('"Watch from my other devices" (F-default-allow.md row 24)', () => {
  it('left unset, lets a viewer on his own desktop watch, never a lesser key, and nothing on a given computer', () => {
    expect(videoRemoteOn(null, { owner: true })).toBe(true)
    expect(videoRemoteOn(null, { owner: false })).toBe(false)
    expect(videoRemoteOn(null, { owner: true, given: true })).toBe(false)
    expect(videoRemoteShown(null)).toBe(true)
    expect(videoRemoteShown(null, true)).toBe(false)
  })
  it('as he set it: on for any viewer the host admits, off for every one', () => {
    for (const owner of [true, false]) {
      expect(videoRemoteOn('1', { owner, given: true })).toBe(true)
      expect(videoRemoteOn('0', { owner })).toBe(false)
    }
    expect(videoRemoteShown('0')).toBe(false)
    expect(videoRemoteShown('1', true)).toBe(true)
  })
})
