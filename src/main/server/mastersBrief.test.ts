import { expect, it } from 'vitest'
import type { SessionMeta } from '@shared/events'
import { mastersBrief } from './mastersBrief'

const master = { id: 'm', parentId: null, title: 'Release', status: 'watching', isMaster: true, archived: false, createdAt: 1, updatedAt: 2 } as unknown as SessionMeta
const brief = async (batch: { finishedAt?: number | null; doneAt?: number }) =>
  (await mastersBrief({ hostId: 'here', listRaw: () => [master], failure: () => null, batch: () => ({ steps: [], needs: [], ...batch }), farThreads: () => [], line: async () => null })).masters[0]

it("carries when the batch was last all done, the edge a window counts the master's pass from", async () => {
  // The batch's own word of its last rest, kept through the next pass's landing.
  expect((await brief({ finishedAt: null, doneAt: 1_500 })).doneAt).toBe(1_500)
  // A row from before that word: the end's own time while it still stands.
  expect((await brief({ finishedAt: 1_000 })).doneAt).toBe(1_000)
  // Never rested: no edge, and the threads' own times answer.
  expect(await brief({ finishedAt: null })).not.toHaveProperty('doneAt')
})
