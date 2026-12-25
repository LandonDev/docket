import type { SFTPWrapper } from 'ssh2'
import { describe, expect, it } from 'vitest'
import { Sftp } from './sftp'

/** An SFTP server that says what it likes: only what `Sftp` asks of ssh2 is made here. */
const hostile = (o: { names?: string[]; most?: number }): Sftp => {
  let left = o.names ?? []
  return new Sftp(
    {
      _maxReadLen: o.most,
      _maxWriteLen: o.most,
      _extensions: {},
      opendir: (_p: string, cb: (e: null, h: Buffer) => void) => cb(null, Buffer.from('h')),
      readdir: (_h: Buffer, cb: (e: unknown, list?: unknown[]) => void) => {
        const list = left
        left = []
        if (!list.length) return cb(Object.assign(new Error('end'), { code: 1 }))
        cb(null, list.map((filename) => ({ filename, longname: filename, attrs: { mode: 0o100644, size: 1, uid: 0, gid: 0, mtime: 1 } })))
      },
      close: (_h: Buffer, cb: () => void) => cb()
    } as unknown as SFTPWrapper,
    'web'
  )
}

describe('a hostile SFTP server', () => {
  it('names nothing outside the folder it was asked for', async () => {
    const names: string[] = []
    for await (const rows of hostile({ names: ['ok', '..', '.', '', '../../etc/passwd', 'a/b', '/etc', 'a\0b', '...', 'back\\slash'] }).folder('/srv')) names.push(...rows.map((r) => r.name))
    expect(names).toEqual(['ok', '...', 'back\\slash'])
  })

  it('has no file asked for a byte at a time', () => {
    expect([hostile({ most: 1 }).readMost, hostile({ most: 1 }).writeMost]).toEqual([4096, 4096])
    expect([hostile({}).readMost, hostile({ most: 2 ** 30 }).readMost]).toEqual([32_000, 255 * 1024])
  })
})
