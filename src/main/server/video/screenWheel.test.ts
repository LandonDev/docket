import { describe, expect, it, vi } from 'vitest'
import { SCREEN_FACE_ID, ScreenWheel } from './screenWheel'
import type { AskViewer } from './rpc'

const MAC = 'env_mac'
const KEY = `screen:${MAC}`
const phone: AskViewer = { kind: 'phone', sector: null, name: 'iPhone' }
const giver: AskViewer = { kind: 'giver', sector: null, name: 'MacBook Pro' }

function wheel() {
  const call = vi.fn(async () => ({ ok: true }))
  const setDriver = vi.fn()
  return { wheel: new ScreenWheel({ call, relay: { setDriver } }), call, setDriver }
}

describe('a Take over of a whole screen from the phone', () => {
  it('is carried only after Face ID, and never asks the computer without it', async () => {
    const { wheel: w, call, setDriver } = wheel()
    await expect(w.drive(MAC, KEY, 'owner', phone)).rejects.toThrow(SCREEN_FACE_ID)
    await expect(w.drive(MAC, KEY, 'owner', phone, { faceId: false })).rejects.toThrow(SCREEN_FACE_ID)
    expect(call).not.toHaveBeenCalled()
    expect(w.driving(KEY)).toBe(false)

    await expect(w.drive(MAC, KEY, 'owner', phone, { faceId: true })).resolves.toEqual({ computer: KEY, driver: 'owner' })
    expect(call).toHaveBeenCalledTimes(1)
    expect(setDriver).toHaveBeenCalledWith(KEY, true)
    expect(w.driving(KEY)).toBe(true)
  })

  it('hands back with no Face ID, and a window takes over as before', async () => {
    const { wheel: w } = wheel()
    await w.drive(MAC, KEY, 'owner', phone, { faceId: true })
    await expect(w.drive(MAC, KEY, 'agent', phone)).resolves.toEqual({ computer: KEY, driver: 'agent' })
    expect(w.driving(KEY)).toBe(false)
    await expect(w.drive(MAC, KEY, 'owner', giver)).resolves.toEqual({ computer: KEY, driver: 'owner' })
  })
})
