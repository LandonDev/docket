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

describe("an own computer's Take over of the giver", () => {
  const own: AskViewer = { kind: 'own', sector: null, name: 'Mac mini', env: 'env_mini' }

  it('is refused on the box where the watch rule refuses it, and names the viewer to a giver that judges it', async () => {
    const call = vi.fn(async () => ({ ok: true }))
    const asks = { ok: false }
    const w = new ScreenWheel({ call, relay: { setDriver: vi.fn() }, mayAsk: () => asks.ok })
    await expect(w.drive(MAC, KEY, 'owner', own)).rejects.toThrow(/refused/)
    expect(call).not.toHaveBeenCalled()
    // Hand back always goes
    await w.drive(MAC, KEY, 'agent', own)
    expect(call).toHaveBeenCalledTimes(1)
    asks.ok = true
    await w.drive(MAC, KEY, 'owner', own)
    expect(call).toHaveBeenLastCalledWith(MAC, expect.objectContaining({ viewer: 'own', viewerEnv: 'env_mini', driver: 'owner' }), expect.any(Number))
  })
})

