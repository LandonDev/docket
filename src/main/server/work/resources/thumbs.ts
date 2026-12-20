import type { MadeRow } from '@shared/contract-resources-made'
import { electronScale } from '../../looks'
import { DEFAULT_TOKENS, htmlRenderTheme } from '@shared/htmlRender'
import { previewStoredPage } from '../../htmlRender'
import type { RecordOf, Store } from './store'
import { pictureType } from './pageFile'
import { archiveJob } from './archiveJobs'

function snippet(m: MadeRow, words: string, dark: boolean) {
  const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  const text = words.slice(0, 640).replace(/\s+/g, ' ').trim().slice(0, 320)
  const content = text.startsWith(m.title) ? text.slice(m.title.length).trim() : text
  const lines = content.match(/.{1,38}(?:\s|$)|.{1,38}/gu) ?? []
  const fit = (s: string, limit: number) => {
    let used = 0,
      out = ''
    for (const c of s) {
      used += /[^\x00-\xff]|[WM@]/.test(c) ? 2 : 1
      if (used > limit) return escape(out.trimEnd() + '…')
      out += c
    }
    return escape(out)
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="236"><rect width="100%" height="100%" fill="${dark ? '#202124' : '#fafafa'}"/><g fill="${dark ? '#eee' : '#222'}" font-family="system-ui,sans-serif"><text x="22" y="38" font-size="19" font-weight="600">${fit(m.title, 27)}</text>${lines
    .slice(0, 7)
    .map((line, i) => `<text x="22" y="${70 + i * 22}" font-size="14">${fit(line, 38)}</text>`)
    .join('')}</g></svg>`
  return 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64')
}
export function textThumbs(m: MadeRow, words: string) {
  return { light: snippet(m, words, false), dark: snippet(m, words, true) }
}
export async function photoThumb(data: Uint8Array) {
  const scaled = await electronScale(Buffer.from(data), 400)
  const bytes = scaled?.small ?? data
  if (bytes.length > 180000) return undefined
  return 'data:image/' + pictureType(bytes) + ';base64,' + Buffer.from(bytes).toString('base64')
}

// Keep the text fallback on headless hosts. Render one page at a time so a backfill
// cannot occupy the preview window's whole queue. Read the file only when its turn comes.
let queue = Promise.resolve()
export function renderPageThumbs(store: Store, r: RecordOf, read: () => Promise<Uint8Array>) {
  if (r.row.kind !== 'page' || r.row.private) return
  const current = () => {
    const now = store.get(r.row.id)
    return now && !now.row.private && now.stamp === r.stamp && now.path === r.path && store.visible(now)
  }
  queue = queue
    .then(async () => {
      if (!current()) return
      const { html } = await archiveJob({ kind: 'readPage', bytes: await read() })
      const images = { light: '', dark: '' }
      for (const mode of ['light', 'dark'] as const) {
        const vars = htmlRenderTheme(DEFAULT_TOKENS[mode], mode).variables
        const css = Object.entries(vars)
          .map(([k, v]) => k + ':' + v + '!important')
          .join(';')
        const styled = html.replace(
          '</head>',
          () =>
            '<style>:root{color-scheme:' + mode + '!important;' + css + '}html,body{max-height:472px;overflow:hidden}</style></head>'
        )
        const shot = await previewStoredPage(styled, mode)
        if (!shot) return
        const thumb = await photoThumb(Buffer.from(shot.png, 'base64'))
        if (!thumb) return
        images[mode] = thumb
      }
      if (current()) store.savePreviews(r.row, images)
    })
    .catch(() => {
      /* Retain the text fallback. */
    })
  return queue
}
