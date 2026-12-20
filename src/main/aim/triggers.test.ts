import { describe, expect, it } from 'vitest'
import { KeyHold } from './triggers'

function rig(taken: string[] = []) {
  const held = new Set<string>()
  let fired = 0
  const callbacks = new Map<string, () => void>()
  const key = new KeyHold(
    {
      register: (accelerator, callback) => {
        if (accelerator === 'Throws') throw new Error('bad accelerator')
        if (taken.includes(accelerator)) return false
        held.add(accelerator)
        callbacks.set(accelerator, callback)
        return true
      },
      unregister: (accelerator) => void held.delete(accelerator)
    },
    () => void (fired += 1)
  )
  return { key, held, callbacks, fired: () => fired }
}

describe('the key of his own', () => {
  it('holds none until he sets one', () => {
    const r = rig()
    expect(r.key.set(null)).toBe(true)
    expect(r.held.size).toBe(0)
    expect(r.key.state(null)).toEqual({ key: null, held: false, error: null })
  })

  it('holds the key and fires the aim', () => {
    const r = rig()
    expect(r.key.set('Control+Alt+C')).toBe(true)
    r.callbacks.get('Control+Alt+C')!()
    expect(r.fired()).toBe(1)
    expect(r.key.state('Control+Alt+C')).toEqual({ key: 'Control+Alt+C', held: true, error: null })
  })

  it('holds a new key before it lets the old one go, and keeps the old one when the new is taken', () => {
    const r = rig(['Command+Shift+Space'])
    r.key.set('Control+Alt+C')
    expect(r.key.set('Command+Shift+Space')).toBe(false)
    expect([...r.held]).toEqual(['Control+Alt+C'])
    expect(r.key.state('Control+Alt+C').error).toBe('Another app holds that key')
    expect(r.key.set('Control+Alt+M')).toBe(true)
    expect([...r.held]).toEqual(['Control+Alt+M'])
  })

  it('says so when this computer cannot hold a key at all', () => {
    const r = rig()
    expect(r.key.set('Throws')).toBe(false)
    expect(r.key.state(null).error).toBe('Not a key this computer can hold')
  })

  it('lets the key go when he clears it and at quit', () => {
    const r = rig()
    r.key.set('Control+Alt+C')
    r.key.set(null)
    expect(r.held.size).toBe(0)
    r.key.set('Control+Alt+C')
    r.key.release()
    expect(r.held.size).toBe(0)
  })
})
