import { existsSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readFile, readdir, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { linkCopies } from './linkCopies'

let dir: string
let root: string
let said: string[]
let copies: ReturnType<typeof linkCopies>
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'link-copies-'))
  root = join(dir, 'Docket')
  said = []
  copies = linkCopies({ root: () => root, index: join(dir, 'index.json'), open: async (p) => (said.push(`open ${p}`), ''), reveal: (p) => void said.push(`show ${p}`) })
})
const of = (version = '1', name = 'Budget.xlsx') => ({ host: 'env_box', path: `/srv/${name}`, version, name, folder: false, bytes: 3 })
const bytes = (text: string) => new TextEncoder().encode(text)
async function copy(from: ReturnType<typeof of>, text: string): Promise<string> {
  const id = await copies.begin(from)
  await copies.part(id, '', bytes(text), 1_700_000_000_000)
  return (await copies.end(id, true))!
}

describe('copies', () => {
  it('lands under its own name, with its time and no run bit, and is used again while the version holds', async () => {
    const at = await copy(of(), 'one')
    expect(at).toBe(join(root, 'Budget.xlsx'))
    expect((await stat(at)).mtimeMs).toBe(1_700_000_000_000)
    expect((await stat(at)).mode & 0o111).toBe(0)
    expect(await copies.kept(of())).toBe(at)
    expect(await copies.kept(of('2'))).toBeNull()
    expect(await copies.kept({ ...of(), host: 'env_mini' })).toBeNull()
  })
  it('puts a newer version in the old one’s place, never over one he changed', async () => {
    const at = await copy(of(), 'one')
    expect(await copy(of('2'), 'two')).toBe(at)
    expect(await readFile(at, 'utf8')).toBe('two')
    await writeFile(at, 'his own words')
    expect(await copy(of('3'), 'three')).toBe(join(root, 'Budget (1).xlsx'))
    expect(await readFile(at, 'utf8')).toBe('his own words')
  })
  it('gives another thing of the same name a number', async () => {
    await copy(of(), 'one')
    expect(await copy({ ...of(), path: '/other/Budget.xlsx' }, 'two')).toBe(join(root, 'Budget (1).xlsx'))
  })
  it('lands a folder as a tree, empty folders too, and keeps a changed one', async () => {
    const pages = (version: string) => ({ ...of(version, 'Test pages'), folder: true })
    const make = async (version: string): Promise<string> => {
      const id = await copies.begin(pages(version))
      await copies.folder(id, 'empty')
      await copies.part(id, 'a/index.html', bytes('<p>'), 1_700_000_000_000)
      await copies.part(id, '.hidden', bytes('h'), 1_700_000_000_000)
      return (await copies.end(id, true))!
    }
    const at = await make('1')
    expect((await readdir(at)).sort()).toEqual(['.hidden', 'a', 'empty'])
    // Finder's own litter is no change of his.
    await writeFile(join(at, '.DS_Store'), 'x')
    expect(await make('2')).toBe(at)
    await writeFile(join(at, 'mine.txt'), 'x')
    expect(await make('3')).toBe(join(root, 'Test pages (1)'))
    expect(existsSync(join(at, 'mine.txt'))).toBe(true)
  })
  it('lets no name climb out of its copy', async () => {
    const id = await copies.begin({ ...of(), folder: true })
    await expect(copies.part(id, '../../escaped', bytes('x'))).rejects.toThrow()
    await expect(copies.folder(id, 'a/../../b')).rejects.toThrow()
    await copies.end(id, false)
    const up = await copies.begin(of('1', '../../up.txt'))
    await copies.part(up, '', bytes('x'), 1)
    expect((await copies.end(up, true))!.startsWith(root + '/')).toBe(true)
  })
  it('leaves nothing behind when it is stopped, and sweeps what a quit left', async () => {
    const id = await copies.begin(of())
    await copies.part(id, '', bytes('x'))
    expect(await copies.end(id, false)).toBeNull()
    expect(await readdir(root)).toEqual([])
    await mkdir(join(root, '.docket-copy-dead'))
    await copies.sweep()
    expect(await readdir(root)).toEqual([])
  })
  it('says when the disk has no room', async () => {
    await expect(copies.begin({ ...of(), bytes: Number.MAX_SAFE_INTEGER })).rejects.toThrow('too little free space')
  })
})

describe('opening', () => {
  const file = async (name: string, text = 'x'): Promise<string> => {
    const at = join(dir, name)
    await writeFile(at, text)
    return at
  }
  it('hands a document to its app, and shows anything that could run', async () => {
    const pdf = await file('a.pdf')
    expect(await copies.open(pdf)).toBe('opened')
    for (const name of ['go.command', 'go.sh', 'tool', 'x.terminal', 'x.desktop', 'x.lnk']) {
      const at = await file(name, '#!/bin/sh\n')
      await chmod(at, 0o755)
      expect(await copies.open(at), name).toBe('shown')
    }
    expect(said.filter((s) => s.startsWith('open '))).toEqual([`open ${pdf}`])
  })
  it('opens a plain folder and only points at a package', async () => {
    const plain = join(dir, 'Test pages')
    const app = join(dir, 'Thing.app')
    const disguised = join(dir, 'Thing')
    await mkdir(plain)
    await mkdir(app)
    await mkdir(join(disguised, 'Contents'), { recursive: true })
    await writeFile(join(disguised, 'Contents', 'Info.plist'), '')
    expect(await copies.open(plain)).toBe('opened')
    expect(await copies.open(app)).toBe('shown')
    expect(await copies.open(disguised)).toBe('shown')
  })
  it('judges a link by what it stands for', async () => {
    const run = await file('go.command')
    await symlink(run, join(dir, 'report.pdf'))
    expect(await copies.open(join(dir, 'report.pdf'))).toBe('shown')
  })
})
