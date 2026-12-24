import { mkdir, mkdtemp, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, expect, it } from 'vitest'
import { CHANGED, fsReadPart, fsTree } from './fsCarry'

let dir: string
beforeEach(async () => void (dir = await mkdtemp(join(tmpdir(), 'fs-carry-'))))
const ALL = { files: 100, bytes: 1e6 }

it('reads a file in parts of one version, and stops when it moved on', async () => {
  const at = join(dir, 'a.txt')
  await writeFile(at, 'hello world')
  const first = await fsReadPart(at, 0, 5)
  expect(Buffer.from(first.dataBase64, 'base64').toString()).toBe('hello')
  expect(first.size).toBe(11)
  expect(Buffer.from((await fsReadPart(at, 5, 100, first.version)).dataBase64, 'base64').toString()).toBe(' world')
  await writeFile(at, 'other words altogether')
  await expect(fsReadPart(at, 5, 100, first.version)).rejects.toThrow(CHANGED)
  await expect(fsReadPart(dir, 0, 5)).rejects.toThrow()
})

it('lists a folder by relative names, without links, litter, keys or sign-ins', async () => {
  await mkdir(join(dir, 'a', 'empty'), { recursive: true })
  await writeFile(join(dir, 'a', 'one.txt'), '12345')
  await writeFile(join(dir, '.env'), 'TOKEN=1')
  await writeFile(join(dir, '.DS_Store'), '')
  await symlink('/etc', join(dir, 'link'))
  const tree = await fsTree(dir, ALL, (real) => real.endsWith('.env'))
  expect(tree.files).toMatchObject([{ relative: 'a/one.txt', size: 5 }])
  expect(tree.folders.sort()).toEqual(['a', 'a/empty'])
  expect(tree).toMatchObject({ bytes: 5, left: 2, over: false })
})

it('answers only that a folder is over, by count or by size', async () => {
  for (const n of [1, 2, 3]) await writeFile(join(dir, `${n}.txt`), '12345')
  expect(await fsTree(dir, { files: 2, bytes: 1e6 })).toMatchObject({ over: true, files: [] })
  expect(await fsTree(dir, { files: 100, bytes: 12 })).toMatchObject({ over: true, files: [] })
  expect(await fsTree(dir, { files: 3, bytes: 15 })).toMatchObject({ over: false, bytes: 15 })
})
