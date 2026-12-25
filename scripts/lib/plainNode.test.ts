import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { plainNode } from './plainNode'

const root = join(import.meta.dirname, '../..')

it('is this Node, and nothing under Electron', () => {
  expect(plainNode({})).toBe(process.execPath)
  expect(() => plainNode({ electron: '39.8.10' })).toThrow(/not Electron/)
})

it('is what every Servers test starts the service with', () => {
  const own = ['src/main/servers', 'src/main/server/servers', 'src/shared/servers'].flatMap((dir) =>
    readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' })
      .filter((f) => /\.(test|testkit)\.tsx?$/.test(f))
      .map((f) => join(dir, f))
  )
  expect(own.length).toBeGreaterThan(20)
  expect(own.filter((f) => readFileSync(join(root, f), 'utf8').includes('process.execPath'))).toEqual([])
})
