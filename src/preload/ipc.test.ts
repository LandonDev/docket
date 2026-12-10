import { beforeEach, describe, expect, it, vi } from 'vitest'

const electron = vi.hoisted(() => {
  let answer: () => void = () => undefined
  const ready = new Promise<void>((resolve) => (answer = resolve))
  return {
    answer: () => answer(),
    ipcRenderer: {
      invoke: vi.fn((channel: string) => (channel === 'boot:handlers' ? ready : Promise.resolve(channel))),
      send: vi.fn(),
      on: vi.fn(),
      removeListener: vi.fn()
    }
  }
})
vi.mock('electron', () => ({ ipcRenderer: electron.ipcRenderer }))

const { ipc } = await import('./ipc')
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('the preload IPC gate', () => {
  beforeEach(() => {
    electron.ipcRenderer.send.mockClear()
  })

  it('sends a boot channel at once and holds the rest until main has its handlers, in order', async () => {
    ipc.send('launch:first-paint')
    ipc.send('session:a')
    ipc.send('session:b')
    const held = ipc.invoke('session.list')
    expect(electron.ipcRenderer.send.mock.calls).toEqual([['launch:first-paint']])
    expect(electron.ipcRenderer.invoke).not.toHaveBeenCalledWith('session.list')

    electron.answer()
    await expect(held).resolves.toBe('session.list')
    await flush()
    expect(electron.ipcRenderer.send.mock.calls).toEqual([['launch:first-paint'], ['session:a'], ['session:b']])
  })

  it('sends everything at once after the answer', () => {
    ipc.send('session:c')
    expect(electron.ipcRenderer.send.mock.calls).toEqual([['session:c']])
  })
})
