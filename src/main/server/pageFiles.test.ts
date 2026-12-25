import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { setMediaDenied, setMediaRoots } from './media'
import { fsPage, grantPage, readPagePart, resetPageTokens, setPageRules, type PageRules } from './pageFiles'

/** What an HTML file's page may read on the computer it lies on. Every file is a dummy. */
let home: string
let project: string
const put = (path: string, text: string | Buffer = 'x'): string => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
  return path
}
const rules = (over: Partial<PageRules> = {}): void =>
  setPageRules({ projects: () => [project], secret: (real) => /\.(pem|key)$|id_rsa$/.test(real) || real.startsWith(join(home, 'app-data')), holds: (real) => real === home, walled: () => false, ...over })
const read = async (token: string, at: string): Promise<string | null> => {
  const part = await readPagePart(token, at, 0, 1 << 20)
  return part && 'dataBase64' in part ? Buffer.from(part.dataBase64, 'base64').toString() : null
}

beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), 'page-files-')))
  project = join(home, 'site')
  mkdirSync(project)
  resetPageTokens()
  setMediaRoots(() => [project])
  setMediaDenied(() => [join(home, 'site', 'history')])
  rules()
})

describe("a page's files", () => {
  it('are its own folder and below, and the project it is in', async () => {
    const page = (await grantPage(put(join(project, 'pages/index.html'), '<p>hi')))!
    put(join(project, 'pages/app.js'), 'app')
    put(join(project, 'shared/site.css'), 'css')
    expect(page).toMatchObject({ path: 'pages/index.html', web: true })
    expect(await read(page.token, 'pages/index.html')).toBe('<p>hi')
    expect(await read(page.token, 'pages/app.js')).toBe('app')
    expect(await read(page.token, 'shared/site.css')).toBe('css')
  })

  it('outside every project are its own folder alone', async () => {
    put(join(home, 'secret-plan.txt'))
    const page = (await grantPage(put(join(home, 'loose/page.html'))))!
    put(join(home, 'loose/img/a.png'), 'png')
    expect(page.path).toBe('page.html')
    expect(await read(page.token, 'img/a.png')).toBe('png')
    for (const at of ['../secret-plan.txt', '/../secret-plan.txt', 'img/../../secret-plan.txt', join(home, 'secret-plan.txt')]) expect(await read(page.token, at), at).toBeNull()
  })

  it('never lie past a link out of the root', async () => {
    const page = (await grantPage(put(join(project, 'index.html'))))!
    put(join(home, 'outside/notes.txt'), 'mine')
    symlinkSync(join(home, 'outside'), join(project, 'out'))
    symlinkSync(join(home, 'outside/notes.txt'), join(project, 'notes.txt'))
    put(join(project, 'real.txt'), 'inside')
    symlinkSync(join(project, 'real.txt'), join(project, 'alias.txt'))
    expect(await read(page.token, 'out/notes.txt')).toBeNull()
    expect(await read(page.token, 'notes.txt')).toBeNull()
    expect(await read(page.token, 'alias.txt')).toBe('inside')
  })

  it('are never a dotfile, a key, a denied folder or a link to one', async () => {
    const page = (await grantPage(put(join(project, 'index.html'))))!
    for (const at of ['.env', '.git/config', 'conf/.secret', 'server.pem', 'keys/id_rsa', 'history/shot.txt']) put(join(project, at))
    symlinkSync(join(project, '.env'), join(project, 'env.txt'))
    symlinkSync(join(project, 'server.pem'), join(project, 'cert.txt'))
    for (const at of ['.env', '.git/config', 'conf/.secret', 'server.pem', 'keys/id_rsa', 'history/shot.txt', 'env.txt', 'cert.txt']) expect(await read(page.token, at), at).toBeNull()
  })

  it('of a page in a worktree under a dot folder are that checkout', async () => {
    const tree = join(project, '.claude/worktrees/one')
    put(join(tree, '.git'), 'gitdir: x')
    put(join(tree, 'css/a.css'), 'css')
    put(join(tree, 'pages/b.js'), 'js')
    const file = put(join(tree, 'pages/index.html'))
    const page = (await grantPage(file, { cwd: tree }))!
    expect(page.path).toBe('pages/index.html')
    expect(await read(page.token, 'css/a.css')).toBe('css')
    // opened with no word of the checkout, its own folder still answers
    const plain = (await grantPage(file))!
    expect(await read(plain.token, '.claude/worktrees/one/pages/b.js')).toBe('js')
    expect(await read(plain.token, '.claude/worktrees/one/css/a.css')).toBeNull()
  })

  it('of a built site are found from its own top folder', async () => {
    const page = (await grantPage(put(join(project, 'dist/docs/index.html'))))!
    put(join(project, 'dist/assets/x.js'), 'built')
    expect(await read(page.token, 'assets/x.js')).toBe('built')
  })

  it('of a copy are that copy alone', async () => {
    const page = (await grantPage(put(join(home, 'app-data/copies/page.html'), 'copy'), { alone: true }))!
    put(join(home, 'app-data/copies/other.html'))
    expect(await read(page.token, page.path)).toBe('copy')
    expect(await read(page.token, 'other.html')).toBeNull()
  })

  it('answer a folder by its index, and name its slash', async () => {
    const page = (await grantPage(put(join(project, 'index.html'))))!
    put(join(project, 'about/index.html'), 'about')
    expect(await readPagePart(page.token, 'about', 0, 10)).toEqual({ redirect: true })
    expect(await read(page.token, 'about/')).toBe('about')
  })
})

describe('the token', () => {
  it('is asked for: none, a wrong one and a folder read nothing', async () => {
    put(join(project, 'index.html'))
    expect(await readPagePart('a'.repeat(32), 'index.html', 0, 10)).toBeNull()
    expect(await grantPage(project)).toBeNull()
    expect(await grantPage(put(join(project, 'site.pem')))).toBeNull()
  })

  it('past the managed roots is given to his own desktop alone', async () => {
    const file = put(join(home, 'elsewhere/page.html'))
    expect(await fsPage(file, undefined, false)).toBeNull()
    expect(await fsPage(file, undefined, true)).not.toBeNull()
    expect(await fsPage(put(join(project, 'a.html')), undefined, false)).not.toBeNull()
  })

  it('says a page of a job that keeps its files to itself has no web', async () => {
    rules({ walled: (real) => real.startsWith(project) })
    expect((await grantPage(put(join(project, 'a.html'))))!.web).toBe(false)
  })
})

describe('the bytes', () => {
  it('come in the range asked, with the size of the whole', async () => {
    const page = (await grantPage(put(join(project, 'index.html'))))!
    put(join(project, 'clip.mp4'), '0123456789')
    expect(await readPagePart(page.token, 'clip.mp4', 4, 3)).toMatchObject({ dataBase64: Buffer.from('456').toString('base64'), size: 10, mime: 'video/mp4' })
  })

  it('carry the type a module script, a style and a font need, and UTF-8 only where the page is', async () => {
    const page = (await grantPage(put(join(project, 'index.html'), 'café')))!
    const mime = async (at: string): Promise<string | undefined> => {
      const part = await readPagePart(page.token, at, 0, 100)
      return part && 'mime' in part ? part.mime : undefined
    }
    put(join(project, 'a.mjs'))
    put(join(project, 'a.css'))
    put(join(project, 'a.woff2'))
    put(join(project, 'old.html'), Buffer.from([0x63, 0xe9, 0x20]))
    expect(await mime('index.html')).toBe('text/html; charset=utf-8')
    expect(await mime('old.html')).toBe('text/html')
    expect([await mime('a.mjs'), await mime('a.css'), await mime('a.woff2')]).toEqual(['text/javascript', 'text/css', 'font/woff2'])
  })
})
