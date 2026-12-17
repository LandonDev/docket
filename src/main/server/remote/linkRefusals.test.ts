import { describe, expect, it } from 'vitest'
import { ClientRequestSchema } from '@shared/contract'
import { PEER_OFFERS_MAX } from '@shared/contract-macbridge'
import { LinkRefusals, REFUSALS_PER_LINK, REFUSAL_MAX, badRequestWords, methodWord } from './linkRefusals'

const book = (): { lines: string[]; refusals: LinkRefusals } => {
  const lines: string[] = []
  return { lines, refusals: new LinkRefusals((line) => lines.push(line)) }
}

describe('a refused link is said once', () => {
  it('writes the first refusal of a link and not its repeats', () => {
    const { lines, refusals } = book()
    expect(refusals.note(7, 'key=K1 name="Mac mini"', 'peer.register', 'forbidden: the proof does not verify')).toBe(true)
    expect(refusals.note(7, 'key=K1 name="Mac mini"', 'peer.register', 'forbidden: the proof does not verify')).toBe(false)
    expect(lines).toEqual(['key=K1 name="Mac mini" peer.register: forbidden: the proof does not verify'])
  })

  it('writes another reason, another method and another link', () => {
    const { lines, refusals } = book()
    refusals.note(7, 'key=K1', 'peer.register', 'forbidden: a')
    refusals.note(7, 'key=K1', 'peer.register', 'forbidden: b')
    refusals.note(7, 'key=K1', 'devices.challenge', 'forbidden: a')
    refusals.note(8, 'key=K1', 'peer.register', 'forbidden: a')
    expect(lines).toHaveLength(4)
  })

  it('says it again after the link closed or registered', () => {
    const { lines, refusals } = book()
    refusals.note('env_box', 'host=env_box', 'peer.register', 'bad request: x')
    refusals.clear('env_box')
    refusals.note('env_box', 'host=env_box', 'peer.register', 'bad request: x')
    expect(lines).toHaveLength(2)
  })

  it('keeps one line, cut to its bound', () => {
    const { lines, refusals } = book()
    refusals.note(1, 'key=K1', 'peer.register', `bad\nrequest:   ${'x'.repeat(2000)}`)
    expect(lines[0]).not.toMatch(/\n/)
    expect(lines[0].length).toBeLessThanOrEqual('key=K1 peer.register: '.length + REFUSAL_MAX)
    expect(lines[0]).toContain('bad request: xxx')
  })

  it('goes quiet on a link that keeps finding new refusals', () => {
    const { lines, refusals } = book()
    for (let i = 0; i < REFUSALS_PER_LINK + 20; i++) refusals.note(1, 'key=K1', `method.${i}`, 'bad request: x')
    expect(lines).toHaveLength(REFUSALS_PER_LINK)
  })
})

describe('the words of a bad request', () => {
  it('names where and what of the registration 1.0.527 sent, and none of its values', () => {
    const offers = Array.from({ length: PEER_OFFERS_MAX + 1 }, (_, i) => `secret-offer-${i}`)
    const parsed = ClientRequestSchema.safeParse({ id: 'r1', method: 'peer.register', params: { from: 'env_mac', offers, proof: 'PROOF-BYTES' } })
    expect(parsed.success).toBe(false)
    if (parsed.success) return
    const words = badRequestWords(parsed.error.issues)
    expect(words).toBe(`bad request: params.offers: Too big: expected array to have <=${PEER_OFFERS_MAX} items`)
    expect(words).not.toContain('secret-offer')
    expect(words).not.toContain('PROOF-BYTES')
  })

  it('counts the issues past the third', () => {
    const issue = (n: number) => ({ path: ['params', `f${n}`], message: 'Invalid input' })
    expect(badRequestWords([1, 2, 3, 4, 5].map(issue))).toBe('bad request: params.f1: Invalid input; params.f2: Invalid input; params.f3: Invalid input; and 2 more')
    expect(badRequestWords([{ path: [], message: 'Invalid input' }])).toBe('bad request: request: Invalid input')
  })

  it('carries a method only when it reads as one', () => {
    expect(methodWord('peer.register')).toBe('peer.register')
    expect(methodWord('x'.repeat(200))).toBe('?')
    expect(methodWord('a b\nc')).toBe('?')
    expect(methodWord(undefined)).toBe('?')
  })
})
