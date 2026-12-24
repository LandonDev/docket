import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { injectHtmlRenderBootstrap } from '@shared/htmlRender'
import { MADE_CAPS } from '@shared/modelTests'
import { setHtmlRenderRoot } from '../htmlRender'
import { bringHome, FarMadeSchema, filesIn, keepMade, kindOf, plainPath, recoverMade } from './made'

let root: string
let dir: string
let out: string
const put = (path: string, body: string | Buffer = 'x'): void => {
  mkdirSync(dirname(join(root, path)), { recursive: true })
  writeFileSync(join(root, path), body)
}
const page = (id: string, html: string, at: number, draft = false): void => {
  const path = `pages/s1/${id}${draft ? '.draft' : ''}.html`
  put(path, html)
  utimesSync(join(root, path), at, at)
}
const keep = (over: Partial<Parameters<typeof keepMade>[0]> = {}) => keepMade({ threads: [{ id: 's1', rows: [] }], dir, change: null, env: process.env, out, ...over })

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'made-'))
  dir = join(root, 'dir')
  out = join(root, 'out')
  mkdirSync(dir)
  setHtmlRenderRoot(join(root, 'pages'))
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('the files an attempt left', () => {
  it('are everything in its folder but harness folders, packages, git and a build\'s own output', async () => {
    for (const path of ['index.html', 'src/a.ts', '.claude/x', '.codex/x', '.git/config', 'node_modules/p/i.js', '.next/x', 'app/package.json', 'app/dist/b.js', 'site/dist/index.html', '.DS_Store']) put(`dir/${path}`)
    expect(await filesIn(dir)).toEqual(['app/package.json', 'index.html', 'site/dist/index.html', 'src/a.ts'])
  })

  it('leave out links, which could lead anywhere on the host', async () => {
    put('secret.txt', 'his')
    put('dir/a.txt', 'mine')
    symlinkSync(join(root, 'secret.txt'), join(dir, 'link.txt'))
    symlinkSync(root, join(dir, 'up'))
    expect((await keep()).files.map((f) => f.path)).toEqual(['a.txt'])
    // A change may name one: judged by where it leads.
    expect((await keep({ change: { names: ['a.txt', 'link.txt', 'up/secret.txt', '../secret.txt'] } })).files.map((f) => f.path)).toEqual(['a.txt'])
  })

  it('past a cap are listed by name and size, and not kept', async () => {
    put('dir/a-big.bin')
    truncateSync(join(dir, 'a-big.bin'), MADE_CAPS.fileBytes + 1)
    for (let i = 0; i < MADE_CAPS.files + MADE_CAPS.listed + 3; i++) put(`dir/n/${String(i).padStart(4, '0')}.txt`)
    const made = await keep()
    expect(made.files[0]).toEqual({ path: 'a-big.bin', size: MADE_CAPS.fileBytes + 1, kind: 'other', kept: false })
    expect(made.files.filter((f) => f.kept)).toHaveLength(MADE_CAPS.files)
    expect(made.files).toHaveLength(MADE_CAPS.files + MADE_CAPS.listed)
    expect(made.more).toBe(4)
    expect(readFileSync(join(out, 'files', 'n', '0000.txt'), 'utf8')).toBe('x')
  })

  it('are shown by what they are, not by a name alone', () => {
    const png = Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), Buffer.alloc(64)])
    expect([kindOf('a.html', Buffer.from('<p>')), kindOf('a.md', Buffer.from('# x')), kindOf('a.java', Buffer.from('class A {}')), kindOf('Makefile', Buffer.from('all:')), kindOf('b.txt', png), kindOf('i.svg', Buffer.from('<svg/>')), kindOf('a.html', Buffer.from([0, 1])), kindOf('x.docx', Buffer.from('PK\x03\x04\0\0')), kindOf('v.mp4', Buffer.from('....')), kindOf('p.pdf', Buffer.from('%PDF-1.7 text'))]).toEqual([
      'page', 'markdown', 'text', 'text', 'image', 'image', 'other', 'other', 'other', 'other'
    ])
  })
})

describe('the pages an attempt showed', () => {
  it('are kept in the order it showed them, a preview once and never beside the page it became', async () => {
    page('d1', '<title>Preview</title><p>one</p>', 10, true)
    page('p1', '<title>Menu</title><p>two</p>', 20)
    page('d2', '<title>Preview</title><p>two</p>', 15, true)
    page('d3', '<title>Preview</title><p>one</p>', 30, true)
    put('pages/s1/p1.page.json', JSON.stringify({ kit: 1, title: 'Tower' }))
    const { pages } = await keep()
    expect(pages.map((p) => [p.file, p.title, p.draft ?? false, p.kit])).toEqual([['1.html', 'Preview', true, undefined], ['2.html', 'Tower', false, 1]])
    expect(readFileSync(join(out, 'pages', '2.html'), 'utf8')).toContain('two')
  })

  it('take the place of the file they were shown from; a file changed since stands beside its page', async () => {
    put('dir/menu.html', '<h1>Menu</h1>')
    put('dir/other.html', '<h1>Other, changed</h1>')
    page('p1', injectHtmlRenderBootstrap('<h1>Menu</h1>'), 1)
    page('p2', injectHtmlRenderBootstrap('<h1>Other</h1>'), 2)
    const made = await keep()
    expect(made.pages).toHaveLength(2)
    expect(made.files.map((f) => f.path)).toEqual(['other.html'])
  })

  it('are read back for a run from before, which says when files were lost', async () => {
    page('p1', '<title>Menu</title>', 1)
    const back = (did: string, inChange = false) => recoverMade({ threads: [{ id: 's1', rows: [] }], out }, did, inChange)
    expect(await back('Read: a\nWrite: /x/menu.html')).toMatchObject({ pages: [{ title: 'Menu' }], files: [], lost: true })
    for (const did of ['apply_patch: {"a":1}', "Bash: cat > menu.html <<'EOF'", 'mcp__app__html_render: /x/menu.html', 'Edit file: menu.html']) expect((await back(did)).lost, did).toBe(true)
    for (const did of ['Read: a', 'Bash: ls 2>&1', 'Not approved: Read: x', '']) expect((await back(did)).lost, did).toBeUndefined()
    // Its files are in its change, which was kept.
    expect((await back('Write: a.ts', true)).lost).toBeUndefined()
  })
})

describe('what another computer sends', () => {
  it('is read as data: a path that leaves the folder is refused with the whole answer', () => {
    for (const bad of ['../x', '/etc/x', 'a/../../x', 'a\\..\\x', 'C:/x', '', 'a//b', './a']) expect(plainPath(bad), bad).toBe(false)
    const file = { path: 'a/b.txt', size: 1, kind: 'text', kept: true }
    expect(FarMadeSchema.safeParse({ files: [file], pages: [] }).success).toBe(true)
    expect(FarMadeSchema.safeParse({ files: [{ ...file, path: '../b' }], pages: [] }).success).toBe(false)
    expect(FarMadeSchema.safeParse({ files: [], pages: [{ file: '../1.html', title: 'x', size: 1 }] }).success).toBe(false)
  })

  it('is written under this computer\'s own caps, and only at the size it said', async () => {
    const files = [{ path: 'a.txt', size: 3, kind: 'text' as const, kept: true }, { path: 'long.txt', size: 3, kind: 'text' as const, kept: true }, { path: 'huge.bin', size: MADE_CAPS.fileBytes + 1, kind: 'other' as const, kept: true }]
    const asked: number[] = []
    const made = await bringHome(out, { files, pages: [] }, async (_of, index) => {
      asked.push(index)
      return { dataBase64: Buffer.from(index === 1 ? 'longer' : 'abc').toString('base64'), size: 3 }
    })
    expect(made.files.map((f) => f.kept)).toEqual([true, false, false])
    expect(asked).toEqual([0, 1])
    expect(readFileSync(join(out, 'files', 'a.txt'), 'utf8')).toBe('abc')
  })
})
