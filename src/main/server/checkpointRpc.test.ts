import { expect, it, vi } from 'vitest'
import type { ClientRequest } from '@shared/contract'
import { handleCheckpoint, UNDO_OFF } from './checkpointRpc'

it('refuses Undo of all and of one file, and leaves Keep and the status as they are', async () => {
  const turns = { status: vi.fn(async () => ({ files: [] })), keep: vi.fn(async () => ({ files: [] })), undo: vi.fn() }
  const ask = (method: string, params: object = {}) => handleCheckpoint({ id: '1', method, params: { sessionId: 's1', ...params } } as unknown as ClientRequest, turns)
  await expect(ask('checkpoint.undo')).rejects.toThrow(UNDO_OFF)
  await expect(ask('checkpoint.undo', { relative: 'a.ts', repos: true })).rejects.toThrow(UNDO_OFF)
  expect(turns.undo).not.toHaveBeenCalled()
  expect(await ask('checkpoint.keep', { relative: 'a.ts' })).toEqual({ handled: true, result: { files: [] } })
  expect(turns.keep).toHaveBeenCalledWith('s1', 'a.ts', undefined)
  expect(await ask('checkpoint.status')).toEqual({ handled: true, result: { files: [] } })
})
