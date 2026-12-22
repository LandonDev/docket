import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import {
  fencedPageReach,
  findLocalImages,
  HtmlRenderImageTooLargeError,
  HtmlRenderImagesNotFoundError,
  HtmlRenderPageTooLargeError,
  inlineLocalImages,
  isImageBytes,
  MAX_IMAGE_BYTES,
  MAX_PAGE_BYTES,
  prepare,
  preview,
  publish,
  removePages,
  setHtmlPreviewer,
  readPage,
  setHtmlRenderRoot
} from './htmlRender'

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16)])

let dir: string
beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'tc-html-'))
  writeFileSync(join(dir, 'shot.png'), PNG)
  writeFileSync(join(dir, 'notes.svg'), '<?xml version="1.0"?><!-- c --><svg xmlns="x"/>')
  writeFileSync(join(dir, 'fake.png'), 'SECRET=hunter2')
})
afterAll(() => rmSync(dir, { recursive: true, force: true }))
afterEach(() => setHtmlPreviewer(null))

describe('findLocalImages', () => {
  it('finds quoted absolute paths, CSS url() and JS strings; skips relative, data and protocol-relative', () => {
    const html = [
      '<img src="/abs/a.png">',
      "<div style=\"background:url(/abs/b.webp)\">",
      "<script>const s = '/abs/c.jpg'; const w = `C:\\\\x\\\\d.gif`</script>",
      '<img src="rel/e.png"><img src="//cdn/f.png"><img src="data:image/png;base64,AA">',
      '<img src="https://x/g.png">'
    ].join('')
    expect(findLocalImages(html).map((m) => m.path)).toEqual([
      '/abs/a.png',
      '/abs/b.webp',
      '/abs/c.jpg',
      'C:\\\\x\\\\d.gif'
    ])
  })
})

describe('isImageBytes', () => {
  it('reads magic bytes and svg roots, not names', () => {
    expect(isImageBytes(PNG)).toBe(true)
    expect(isImageBytes(Buffer.from('<?xml version="1.0"?>\n<!DOCTYPE svg [ <!ENTITY a "x>"> ]>\n<svg/>'))).toBe(true)
    expect(isImageBytes(Buffer.from('<svgx/>'))).toBe(false)
    expect(isImageBytes(Buffer.from('SECRET=hunter2'))).toBe(false)
    expect(isImageBytes(Buffer.from('RIFF\0\0\0\0WEBPVP8 '))).toBe(true)
  })
})

describe('inlineLocalImages', () => {
  it('inlines readable images as data URIs and lists the rest as missing', async () => {
    const shot = join(dir, 'shot.png')
    const svg = join(dir, 'notes.svg')
    const html = `<img src="${shot}"><div style="background:url(${svg})"><img src="${join(dir, 'nope.png')}"><img src="${join(dir, 'fake.png')}">`
    const result = await inlineLocalImages(html)
    expect(result.html).toContain(`src="data:image/png;base64,${PNG.toString('base64')}"`)
    expect(result.html).toContain('url(data:image/svg+xml;base64,')
    expect(result.html).toContain(join(dir, 'nope.png'))
    expect(result.html).toContain(join(dir, 'fake.png'))
    expect(result.missing).toEqual([join(dir, 'nope.png'), join(dir, 'fake.png')])
  })

  it('rejects an image over the limit and a page over the cap with messages that say what to do', async () => {
    const big = join(dir, 'big.png')
    writeFileSync(big, Buffer.concat([PNG, Buffer.alloc(MAX_IMAGE_BYTES)]))
    await expect(inlineLocalImages(`<img src="${big}">`)).rejects.toThrow(HtmlRenderImageTooLargeError)
    await expect(inlineLocalImages(`<img src="${big}">`)).rejects.toThrow(/at most 10\.0 MiB/)
    rmSync(big)
    const three = join(dir, 'nine.png')
    writeFileSync(three, Buffer.concat([PNG, Buffer.alloc(9 * 1024 * 1024)]))
    const page = Array.from({ length: 3 }, () => `<img src="${three}">`).join('')
    await expect(inlineLocalImages(page)).rejects.toThrow(HtmlRenderPageTooLargeError)
    await expect(inlineLocalImages(page)).rejects.toThrow(
      new RegExp(`the limit is ${(MAX_PAGE_BYTES / 1024 / 1024).toFixed(1)} MiB`)
    )
    rmSync(three)
  })
})

describe('prepare and preview', () => {
  it('prepare injects the bootstrap first and fails on missing images', async () => {
    const page = await prepare(`<p>hi</p><img src="${join(dir, 'shot.png')}">`)
    expect(page.startsWith('<!doctype html><head><meta charset="utf-8">')).toBe(true)
    expect(page).toContain('data:image/png;base64,')
    await expect(prepare(`<img src="${join(dir, 'nope.png')}">`)).rejects.toThrow(
      HtmlRenderImagesNotFoundError
    )
  })

  it('preview clamps the width, defaults to dark and reports missing images', async () => {
    const calls: unknown[] = []
    setHtmlPreviewer({
      preview: async (input) => {
        calls.push(input)
        return { png: 'AAAA', contentHeight: 300, capturedHeight: 300, consoleMessages: [] }
      },
      measure: async () => ({ heights: [] })
    })
    const result = await preview({ html: `<img src="${join(dir, 'nope.png')}">`, width: 9000 })
    expect(result.width).toBe(1600)
    expect(result.missingImages).toEqual([join(dir, 'nope.png')])
    expect(result.png).toBe('AAAA')
    expect(calls[0]).toMatchObject({ width: 1600, appearance: 'dark' })
    expect((calls[0] as { html: string }).html).toContain('<style id="tc-theme">')
  })

  it('preview without a previewer says so', async () => {
    await expect(preview({ html: '<p/>' })).rejects.toThrow(/not available/)
  })
})

describe('publish and removePages', () => {
  it('writes the page under the root and returns a clamped reference with sorted heights', async () => {
    const root = join(dir, 'renders')
    mkdirSync(root)
    setHtmlRenderRoot(root)
    setHtmlPreviewer({
      preview: async () => {
        throw new Error('unused')
      },
      measure: async (_html, widths) => ({ heights: widths.map((w) => [w, 1000 - w] as const).reverse(), findings: ['a box inside a box: 1 place, div in div'] })
    })
    const { reference, findings } = await publish({
      sessionId: 'sess-1',
      html: '<p>x</p>',
      title: '  Chart  ',
      height: 99_999
    })
    expect(findings).toEqual(['a box inside a box: 1 place, div in div'])
    expect(reference).toMatchObject({ sessionId: 'sess-1', title: 'Chart', height: 2000 })
    expect(reference.pageId).toMatch(/^[\w-]{16}$/)
    expect(reference.heights?.map(([w]) => w)).toEqual([320, 400, 480, 560, 640, 704, 768])
    const file = join(root, 'sess-1', `${reference.pageId}.html`)
    expect(readFileSync(file, 'utf8')).toContain('<p>x</p>')
    expect(await readPage('sess-1', reference.pageId)).toContain('<p>x</p>')
    expect(await readPage('sess-1', 'absent')).toBeNull()
    expect(await readPage('../escape', reference.pageId)).toBeNull()

    await removePages(['sess-1', '../escape'])
    expect(existsSync(join(root, 'sess-1'))).toBe(false)
    expect(existsSync(root)).toBe(true)
  })

  it('publishes without heights when measuring fails', async () => {
    setHtmlRenderRoot(join(dir, 'renders'))
    setHtmlPreviewer({
      preview: async () => {
        throw new Error('unused')
      },
      measure: async () => {
        throw new Error('window gone')
      }
    })
    const { reference, findings } = await publish({ sessionId: 's2', html: '<p/>', title: 'T', height: 100 })
    expect(reference.heights).toBeUndefined()
    expect(findings).toBeUndefined()
    await removePages(['s2'])
  })
})

describe('a page named by path', () => {
  const stub = () =>
    setHtmlPreviewer({
      preview: async (input) => ({ png: 'AAAA', contentHeight: 10, capturedHeight: 10, consoleMessages: [{ level: 'log', text: input.html.includes('from a file') ? 'read' : 'not read' }] }),
      measure: async (_html, widths) => ({ heights: widths.map((w) => [w, 300] as const) })
    })

  it('reads a .html file once and uses it for both tools; with no height the frame fits the page', async () => {
    stub()
    setHtmlRenderRoot(join(dir, 'renders'))
    const file = join(dir, 'page.html')
    writeFileSync(file, '<h1>from a file</h1>')
    expect((await preview({ path: file })).consoleMessages[0]?.text).toBe('read')
    const { reference } = await publish({ sessionId: 'sp', path: file, title: 'T' })
    expect(await readPage('sp', reference.pageId)).toContain('<h1>from a file</h1>')
    expect(reference.height).toBe(2000)
    await removePages(['sp'])
  })

  it('reads only what a page may be, and says what to do', async () => {
    stub()
    const read = (input: { html?: string; path?: string }) => preview(input).then(() => 'ok', (err: Error) => err.message)
    writeFileSync(join(dir, 'secret.html'), Buffer.from([0x3c, 0x70, 0x3e, 0x00, 0x01]))
    writeFileSync(join(dir, 'empty.html'), '  ')
    expect(await read({})).toMatch(/^Pass parts, the page as data; html, a page written by hand; or path/)
    expect(await read({ html: '<p/>', path: join(dir, 'page.html') })).toBe('Pass one of parts, html or path.')
    expect(await read({ path: 'page.html' })).toMatch(/not an absolute path/)
    expect(await read({ path: join(dir, 'shot.png') })).toMatch(/not a \.json or \.html file/)
    expect(await read({ path: join(dir, 'none.html') })).toMatch(/could not be read/)
    expect(await read({ path: dir + '/' })).toMatch(/not a \.json or \.html file/)
    expect(await read({ path: join(dir, 'secret.html') })).toMatch(/not a text file/)
    expect(await read({ path: join(dir, 'empty.html') })).toMatch(/is empty/)
  })
})

describe('a page named by path, for a thread held inside a fence', () => {
  const stub = () =>
    setHtmlPreviewer({
      preview: async (input) => ({ png: 'AAAA', contentHeight: 10, capturedHeight: 10, consoleMessages: [{ level: 'log', text: input.html }] }),
      measure: async (_html, widths) => ({ heights: widths.map((w) => [w, 300] as const) })
    })

  it('reads its own folder and attachments, and nothing else: not another thread\'s attachments, not a link out', async () => {
    stub()
    const job = join(dir, 'job')
    const mine = join(job, '.temp-code', 'attachments', 'me')
    const theirs = join(job, '.temp-code', 'attachments', 'them')
    const other = join(dir, 'other-job')
    for (const folder of [mine, theirs, other]) mkdirSync(folder, { recursive: true })
    writeFileSync(join(job, 'page.html'), '<p>in my folder</p>')
    writeFileSync(join(mine, 'page.html'), '<p>in my attachments</p>')
    writeFileSync(join(theirs, 'page.html'), '<p>SECRET of a sibling</p>')
    writeFileSync(join(other, 'page.html'), '<p>SECRET of another job</p>')
    writeFileSync(join(other, 'data.json'), '{"password": "SECRET-hunter2"}')
    symlinkSync(join(other, 'page.html'), join(job, 'link.html'))
    symlinkSync(join(other, 'data.json'), join(mine, 'link.json'))
    const mayRead = fencedPageReach({ folder: job, own: [mine] })
    const read = (path: string) => preview({ path, mayRead }).then((r) => r.consoleMessages[0]!.text, (err: Error) => `refused: ${err.message}`)

    expect(await read(join(job, 'page.html'))).toContain('in my folder')
    expect(await read(join(mine, 'page.html'))).toContain('in my attachments')
    for (const path of [join(theirs, 'page.html'), join(other, 'page.html'), join(other, 'data.json'), join(job, 'link.html'), join(mine, 'link.json'), join(other, 'absent.html')]) {
      const answer = await read(path)
      // One answer for a file outside and a file that is not there, and none of it the file's text.
      expect(answer).toBe(`refused: ${path} could not be read; a page's file must be in this thread's own folder or its attachments.`)
      expect(answer).not.toContain('SECRET')
    }
    // A repo the thread opened is its checkout: the page it built there reads, and the rest stays shut (row 43).
    const opened = fencedPageReach({ folder: job, own: [mine], checkouts: [other] })
    expect(await opened(realpathSync(join(other, 'page.html')))).toBe(true)
    expect(await opened(realpathSync(join(theirs, 'page.html')))).toBe(false)
    // The same files for a thread with no fence, which reads the host's files itself.
    expect(await preview({ path: join(other, 'page.html') }).then((r) => r.consoleMessages[0]!.text)).toContain('another job')
  })

  it('reads only its own pictures: a kit page\'s pictures part and a free page\'s img alike', async () => {
    stub()
    const job = join(dir, 'job-pics')
    const mine = join(job, '.temp-code', 'attachments', 'me')
    const theirs = join(job, '.temp-code', 'attachments', 'them')
    const other = join(dir, 'other-pics')
    for (const folder of [mine, theirs, other]) mkdirSync(folder, { recursive: true })
    for (const file of [join(job, 'own.png'), join(mine, 'shot.png'), join(theirs, 'shot.png'), join(other, 'shot.png')]) writeFileSync(file, PNG)
    symlinkSync(join(other, 'shot.png'), join(job, 'link.png'))
    const mayRead = fencedPageReach({ folder: job, own: [mine] })
    const outside = [join(theirs, 'shot.png'), join(other, 'shot.png'), join(job, 'link.png')]

    // Its own pictures are inlined, as a kit page and as a free page.
    setHtmlRenderRoot(join(dir, 'renders-pics'))
    const kit = await publish({ sessionId: 'sp1', parts: [{ pictures: [join(job, 'own.png'), join(mine, 'shot.png')] }], title: 'T', mayRead })
    expect((await readPage('sp1', kit.reference.pageId))!.match(/src="data:image\/png;base64,/g)).toHaveLength(2)
    expect((await inlineLocalImages(`<img src="${join(mine, 'shot.png')}">`, mayRead)).missing).toEqual([])

    for (const path of outside) {
      // Refused with the words a missing picture gets, for both kinds of page, and never inlined.
      const missing = `These local images could not be read: ${path}. Use absolute paths to existing image files, or remove them.`
      await expect(publish({ sessionId: 'sp1', parts: [{ pictures: [path] }], title: 'T', mayRead })).rejects.toThrow(missing)
      await expect(publish({ sessionId: 'sp1', html: `<img src="${path}">`, title: 'T', mayRead })).rejects.toThrow(missing)
      const shown = await preview({ html: `<img src="${path}"><div style="background:url(${path})"></div>`, mayRead })
      expect(shown.missingImages).toEqual([path])
      expect(shown.consoleMessages[0]!.text).not.toContain('data:image')
    }
    // A thread with no fence reads them, as before.
    expect((await inlineLocalImages(`<img src="${join(other, 'shot.png')}">`)).missing).toEqual([])
    await removePages(['sp1'])
  })

  it('a parts file that is not one says so without quoting it', async () => {
    stub()
    writeFileSync(join(dir, 'torn.json'), '{"password": "SECRET-hunter2"')
    writeFileSync(join(dir, 'other.json'), '{"password": "SECRET-hunter2"}')
    writeFileSync(join(dir, 'wrong.json'), '[{"callout": "x", "tone": "SECRET-hunter2"}]')
    const read = (name: string) => preview({ path: join(dir, name) }).then(() => 'ok', (err: Error) => err.message)
    expect(await read('torn.json')).toBe(`${join(dir, 'torn.json')} is not JSON; a parts file is a list, or {"parts": [...]}.`)
    expect(await read('other.json')).toMatch(/^parts must be a list/)
    expect(await read('wrong.json')).toBe('part 1 (callout): tone must be "ok", "warn", "bad" or "info"; got words')
  })

  it('publishing parts leaves its page and its data, and nothing else', async () => {
    stub()
    const root = join(dir, 'renders-kit')
    setHtmlRenderRoot(root)
    const { reference } = await publish({ sessionId: 'sk', parts: ['x'], title: 'T' })
    expect(readdirSync(join(root, 'sk')).sort()).toEqual([`${reference.pageId}.html`, `${reference.pageId}.page.json`])
    // The call is recorded for the field report: how it came and its size, never its words.
    const calls = readFileSync(join(root, 'calls.jsonl'), 'utf8').trim().split('\n').map((line) => JSON.parse(line))
    expect(calls).toEqual([{ at: expect.any(Number), tool: 'html_render', mode: 'parts', kit: true, bytes: 5, findings: 0, sessionId: 'sk', pageId: reference.pageId }])
    await removePages(['sk'])
    expect(existsSync(join(root, 'sk'))).toBe(false)
  })
})
