import { expect, it } from 'vitest'
import type { ServerRecord } from '../contract-servers'
import { mergeRecords, recordWords } from './recordWords'

const row = (seq: number, at: number): ServerRecord => ({ seq, at, by: { who: 'owner', via: 'window' }, act: 'servers.run', serverId: 's', what: `c${seq}`, outcome: 'ok' })

it('says an act in the past, a command as code, an error as itself', () => {
  expect(recordWords({ act: 'servers.run', what: 'uptime', outcome: 'ok' })).toEqual({ did: 'Ran', what: 'uptime', code: true })
  expect(recordWords({ act: 'servers.access.set', what: 'web-1: free', outcome: 'ok' })).toMatchObject({ did: 'Set access,', what: 'web-1: Run freely' })
  expect(recordWords({ act: 'servers.files.read', what: 'Read /etc/hosts', outcome: 'ok' })).toEqual({ did: '', what: 'Read /etc/hosts', code: false })
  expect(recordWords({ act: 'connect', what: 'Could not reach web-1.', outcome: 'failed' })).toMatchObject({ did: '', what: 'Could not reach web-1.' })
  expect(recordWords({ act: 'servers.pass.end', what: 'pass_1', outcome: 'ok' })).toMatchObject({ did: 'Ended an allowance', what: '' })
  for (const outcome of ['asked', 'allowed', 'refused'] as const) expect(recordWords({ act: 'servers.run', what: 'uptime', outcome }).did).toBe('Run')
  expect(recordWords({ act: 'servers.run', what: 'uptime', outcome: 'failed' })).toMatchObject({ did: 'Ran', what: 'uptime' })
  expect(recordWords({ act: 'servers.remove', what: 'web-1', outcome: 'asked' }).did).toBe('Remove')
  expect(recordWords({ act: 'servers.secret.ask', what: 'password of web-1', outcome: 'refused' }).did).toBe('Type the')
  expect(recordWords({ act: 'servers.newer.act', what: '', outcome: 'ok' }).did).toBe('servers.newer.act')
})

it('merges the records of several computers by time, and holds a row back while a newer one may be unread', () => {
  const home = { env: null, rows: [row(9, 90), row(8, 50)], more: true }
  const mac = { env: 'mac', rows: [row(3, 70), row(2, 20), row(1, 10)], more: false }
  expect(mergeRecords([home, mac]).rows.map((r) => r.at)).toEqual([90, 70, 50])
  expect(mergeRecords([{ ...home, more: false }, mac])).toMatchObject({ rows: [{ at: 90 }, { at: 70, env: 'mac' }, { at: 50 }, { at: 20 }, { at: 10 }], more: false })
  expect(mergeRecords([])).toEqual({ rows: [], more: false })
})
