import { describe, expect, it } from 'vitest'
import { withAudioKind } from './contract-attachments'

describe('a sound attachment', () => {
  it('a file a window sent with an audio mime is stamped audio; everything else is left as it came', () => {
    const list = [
      { path: '/a.m4a', kind: 'file', mime: 'audio/mp4' },
      { path: '/b.pdf', kind: 'file', mime: 'application/pdf' },
      { path: '/c.png', kind: 'image', mime: 'image/png' },
      { path: '/d', kind: 'file' }
    ]
    expect(withAudioKind(list).map((a) => a.kind)).toEqual(['audio', 'file', 'image', 'file'])
  })
})
