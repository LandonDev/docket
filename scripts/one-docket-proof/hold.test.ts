import { describe, expect, it } from 'vitest'
import { hold, HOLDS } from './scripted.mjs'

// The scratch processes of the Stop proof (`proof running NAME`, README "Stop on the pair"). In a file of their
// own: they need nothing of Linux, where proof.test.ts takes its locks with `flock`.
describe('a scripted thread’s scratch processes (the Stop proof)', () => {
  it('holds only the two kinds it names: nothing a script says is run', () => {
    expect(HOLDS).toEqual(['own', 'beside'])
    for (const kind of ['sh', 'rm -rf /', '', undefined, { own: true }]) expect(() => hold(kind)).toThrow('Unsupported hold')
  })

  it('a hold is one sleeping process, ended by the SIGTERM a Stop sends', async () => {
    const { pid } = hold('beside')
    expect(process.kill(pid, 0)).toBe(true)
    process.kill(pid, 'SIGTERM')
    await new Promise((done) => setTimeout(done, 200))
    expect(() => process.kill(pid, 0)).toThrow()
  })
})
