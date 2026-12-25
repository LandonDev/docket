import { expect, it } from 'vitest'
import { emptyServersState, type ServerLive } from '@shared/contract-servers'
import { serversDoctor } from './doctor'

it("says whether the service runs, its build and how many servers it is connected to", () => {
  const live = (serverId: string, state: ServerLive['state']): ServerLive => ({ serverId, state, error: null, latencyMs: null, since: 1 })
  const ready = { ...emptyServersState({ state: 'ready', why: null, build: '1.0.570', updateWaits: true, startedAt: 5 }), live: [live('a', 'ready'), live('b', 'failed')] }
  expect(serversDoctor(ready)).toEqual({ state: 'ready', build: '1.0.570', updateWaits: true, since: 5, connections: 1, words: 'Servers 1.0.570 runs, connected to 1 server. A newer one waits.' })
  expect(serversDoctor(emptyServersState({ state: 'absent', why: 'Servers is not set up on this computer.', build: null, updateWaits: false, startedAt: null }))).toMatchObject({ connections: 0, words: 'Servers is not set up on this computer.' })
})
