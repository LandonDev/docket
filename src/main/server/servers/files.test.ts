import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { ServerStream } from '@shared/servers/service'
import type { StreamFrame } from '@shared/servers/wire'
import { pipeFile, type FileAsk } from './files'

it('two files that come to one name at once: one lands, the other hears that the name is taken', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'docket-files-'))
  try {
    const real = join(dir, 'README')
    const take = async (part: string, text: string): Promise<string | null> => {
      let said: string | null = 'nothing'
      let hear: ((f: StreamFrame) => void) | null = null
      const stream: ServerStream = { kind: 'file', send: (f) => (f.type === 'end' && (said = f.end.error), true), onFrame: (fn) => void (hear = fn), onDrain: () => {}, onClose: () => {}, close: () => {} }
      const ask = { push: 'file', what: 'bytes', file: real, write: true, replace: false, offset: 0, part } as unknown as FileAsk
      const taking = pipeFile(ask, stream, { root: () => real, entry: () => {} })
      while (!hear) await new Promise((r) => setImmediate(r))
      const send = hear as (f: StreamFrame) => void
      send({ type: 'data', offset: 0, bytes: Buffer.from(text) })
      send({ type: 'end', end: { code: 0, error: null, words: null } })
      await taking
      return said
    }
    for (let i = 0; i < 20; i++) {
      const said = await Promise.all([take('one', 'first'), take('two', 'second')])
      expect([...said].sort()).toEqual(['exists', null])
      expect(readFileSync(real, 'utf8')).toBe(said[0] === null ? 'first' : 'second')
      // the part of the other stands ready for a name of its own
      expect(readdirSync(dir)).toHaveLength(2)
      for (const n of readdirSync(dir)) rmSync(join(dir, n))
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
