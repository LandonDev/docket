import { describe, expect, it } from 'vitest'
import type { ServerPush } from '@shared/contract'
import type { MacBridgeRequest } from '@shared/contract-macbridge'
import type { Target } from '@shared/computerKind'
import type { FarAskReport } from '@shared/farAsks'
import { FarAskBook, type FarWho } from './farAskBook'

const request = (id: string, createdAt = 0): MacBridgeRequest =>
  ({ id, environmentId: 'env_box', hostName: 'box', sessionId: 's1', threadTitle: 'Fix the build', kind: 'run', method: 'mac.run', argv: ['ls'], cwd: '/Users/me', createdAt, expiresAt: createdAt + 1, status: 'pending' }) as MacBridgeRequest

const plain = (id: string, at = 0): FarAskReport => ({ floor: null, request: request(id, at) })
const sudo = (id: string, at = 0): FarAskReport => ({ floor: 'sudo', request: request(id, at) })

function book(kinds: Record<string, Target> = { env_mini: 'own', env_air: 'own', env_giver: 'giver', env_pc: 'given' }) {
  const calls: { envId: string; args: Record<string, unknown> }[] = []
  const b = new FarAskBook({
    targetOf: (envId) => kinds[envId] ?? null,
    nameOf: (envId) => envId.replace('env_', ''),
    call: async (envId, args) => {
      calls.push({ envId, args })
      return { ok: true }
    }
  })
  return { b, calls }
}

const giver: FarWho = { caller: 'giver', own: 'env_giver', by: '14-inch' }
const phone: FarWho = { caller: 'phone', own: null, by: 'iPhone' }
const air: FarWho = { caller: 'own', own: 'env_air', by: 'Air' }

describe('FarAskBook', () => {
  it('keeps what each computer reports, named and kinded, and drops it with its link', () => {
    const { b } = book()
    b.report('env_mini', 7, [plain('a', 2)])
    b.report('env_giver', 8, [plain('b', 1)])
    expect(b.all().map((a) => [a.computer, a.computerName, a.target, a.request.id])).toEqual([
      ['env_giver', 'giver', 'giver', 'b'],
      ['env_mini', 'mini', 'own', 'a']
    ])
    b.closed(7)
    expect(b.all().map((a) => a.request.id)).toEqual(['b'])
  })

  it('keeps nothing for a computer of no kind on the box', () => {
    const { b } = book()
    b.report('env_stranger', 1, [plain('a')])
    expect(b.all()).toEqual([])
  })

  it('lists to each socket what it may answer, and pushes it again at each change', () => {
    const { b } = book()
    const heard: ServerPush[] = []
    b.report('env_mini', 1, [plain('a'), sudo('f')])
    b.report('env_giver', 2, [plain('g')])
    expect(b.list(10, () => air, (p) => heard.push(p)).map((a) => a.request.id)).toEqual(['a'])
    expect(b.list(11, () => phone, () => {}).map((a) => a.request.id)).toEqual(['a', 'f', 'g'])
    expect(b.list(12, () => giver, () => {}).map((a) => a.request.id)).toEqual(['a', 'f'])
    b.report('env_mini', 1, [])
    expect(heard).toEqual([{ push: 'macBridge.far', asks: [] }])
    b.closed(10)
    b.report('env_mini', 1, [plain('z')])
    expect(heard).toHaveLength(1)
  })

  it('carries an answer down with who gave it', async () => {
    const { b, calls } = book()
    b.report('env_mini', 1, [plain('a'), sudo('f')])
    await expect(b.decide(air, { computer: 'env_mini', id: 'a', allow: true, remember: 'program' })).resolves.toEqual({ ok: true })
    await expect(b.decide(phone, { computer: 'env_mini', id: 'f', allow: true, faceId: true })).resolves.toEqual({ ok: true })
    expect(calls).toEqual([
      { envId: 'env_mini', args: { id: 'a', allow: true, remember: 'program', caller: 'own', by: 'Air' } },
      { envId: 'env_mini', args: { id: 'f', allow: true, faceId: true, caller: 'phone', by: 'iPhone' } }
    ])
  })

  it('names each refusal on the box, and carries nothing down', async () => {
    const { b, calls } = book()
    b.report('env_mini', 1, [plain('a'), sudo('f')])
    b.report('env_giver', 2, [plain('g')])
    b.report('env_pc', 3, [plain('p')])
    await expect(b.decide(air, { computer: 'env_mini', id: 'f', allow: true })).rejects.toThrow('forbidden: sudo is answered at that computer, on the giver or on his phone')
    await expect(b.decide(phone, { computer: 'env_mini', id: 'f', allow: true })).rejects.toThrow('forbidden: sudo needs Face ID on the phone')
    await expect(b.decide(air, { computer: 'env_giver', id: 'g', allow: true })).rejects.toThrow('forbidden: an ask on the giver is answered there or on his phone')
    await expect(b.decide(air, { computer: 'env_pc', id: 'p', allow: true })).rejects.toThrow("answers only another of his own computers' asks")
    const never: [FarWho['caller'], string][] = [
      ['thread', "forbidden: a thread's tool never answers an ask"],
      ['box', "forbidden: the box's own socket never answers an ask"],
      ['mcp', 'forbidden: an mcp key never answers an ask'],
      ['given', 'forbidden: a given computer never answers an ask'],
      ['managed', 'forbidden: a managed computer never answers an ask'],
      ['admin', 'forbidden: an old full key never answers an ask']
    ]
    for (const [caller, words] of never) await expect(b.decide({ caller, own: null, by: 'x' }, { computer: 'env_mini', id: 'a', allow: true })).rejects.toThrow(words)
    await expect(b.decide(giver, { computer: 'env_mini', id: 'gone', allow: true })).rejects.toThrow('that ask is no longer waiting')
    expect(calls).toEqual([])
  })
})
