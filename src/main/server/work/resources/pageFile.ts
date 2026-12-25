import { createHash } from 'node:crypto'
import { parse, serialize, serializeOuter, type DefaultTreeAdapterMap } from 'parse5'
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate'

// Meta comes before all author content. The frame also denies scripts, popups, forms and navigation.
// Even a page opened outside the frame cannot call out or navigate itself with inline code.
export const PAGE_CSP =
  "default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'none'; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'"
const deny = new Set(
  'script noscript template iframe frame frameset object embed base meta link portal fencedframe applet foreignObject animate animateTransform set'
    .toLowerCase()
    .split(' ')
)
const remote = new Set('src srcset href xlink:href ping action formaction data poster background manifest cite longdesc'.split(' '))
export function sealedPage(html: string) {
  const doc = parse(html)
  const words: string[] = []
  function walk(parent: DefaultTreeAdapterMap['parentNode']) {
    parent.childNodes = parent.childNodes.filter((node) => {
      if (!('tagName' in node)) {
        if (node.nodeName === '#text' && 'value' in node && !('tagName' in parent && parent.tagName === 'style'))
          words.push(node.value)
        return node.nodeName !== '#comment'
      }
      if (deny.has(node.tagName.toLowerCase())) return false
      node.attrs = node.attrs.filter((a) => {
        const name = a.name.toLowerCase()
        if (name.startsWith('on') || name === 'srcdoc' || name === 'target') return false
        if (!remote.has(name)) return true
        return (
          (name === 'href' && a.value.startsWith('#')) ||
          (['src', 'href'].includes(name) && /^data:image\/(?:png|jpeg|gif|webp|avif);base64,/i.test(a.value))
        )
      })
      walk(node)
      return true
    })
  }
  walk(doc)
  // Construct the outer document ourselves. A serialized attribute can contain a literal <head>.
  const root = doc.childNodes.find((n) => 'tagName' in n && n.tagName === 'html')
  if (!root || !('tagName' in root)) throw new Error('Missing document.')
  const head = root.childNodes.find((n) => 'tagName' in n && n.tagName === 'head')
  const body = root.childNodes.find((n) => 'tagName' in n && n.tagName === 'body')
  const out =
    '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' +
    PAGE_CSP +
    '"><meta http-equiv="x-dns-prefetch-control" content="off">' +
    (head && 'tagName' in head ? serialize(head) : '') +
    '</head>' +
    (body ? serializeOuter(body) : '<body></body>') +
    '</html>'
  return { html: out, words: words.join(' ').replace(/\s+/g, ' ').trim() }
}

/** Pictures leave the page before it is parsed: the parser keeps one string per character of an attribute, so a page
 *  with 8 MB of pictures in it ran the worker out of memory. A stand-in is itself a data picture, so the seal judges it as one. */
const DATA_PICTURE = /data:image\/(png|jpeg|gif|webp|avif);base64,([a-z0-9+/=]+)/gi
const STAND_IN = /data:image\/(png|jpeg|gif|webp|avif);base64,tc-([a-f0-9]{64})/g
const ENTRY = /tc-entry:pictures\/([a-f0-9]{64})\.(png|jpeg|gif|webp|avif)/g
const standIn = (key: string, ext: string) => 'data:image/' + ext + ';base64,tc-' + key

const pictureKey = (bytes: Uint8Array, ext: string) => 'pictures/' + createHash('sha256').update(bytes).digest('hex') + '.' + ext
/** `parts`: a kit page's parts, kept beside its sealed copy so the page opens as the kit drew it (runPage.ts). */
export function packPage(title: string, source: string, parts?: unknown) {
  const entries: Record<string, Uint8Array> = {}
  const held = new Map<string, Uint8Array>()
  const light = source.replace(DATA_PICTURE, (_, type: string, data: string) => {
    const bytes = Buffer.from(data, 'base64')
    const ext = type.toLowerCase()
    const key = pictureKey(bytes, ext)
    held.set(key, bytes)
    return standIn(key.slice('pictures/'.length, 'pictures/'.length + 64), ext)
  })
  const { html, words } = sealedPage(light)
  const body = html.replace(STAND_IN, (whole, ext: string, hash: string) => {
    const key = 'pictures/' + hash + '.' + ext
    const bytes = held.get(key)
    if (!bytes) return whole
    entries[key] = bytes
    return 'tc-entry:' + key
  })
  entries['page.json'] = strToU8(JSON.stringify({ format: 1, title, html: body, ...(parts === undefined ? {} : { parts }) }))
  entries['preview.md'] = strToU8(words)
  return { bytes: zipSync(entries, { level: 1 }), words }
}
export type Picture = { data: Uint8Array; caption: string; note?: string; id: string; at: number; w?: number; h?: number }
export function pictureType(b: Uint8Array) {
  const h = Buffer.from(b.subarray(0, 12)).toString('hex')
  if (h.startsWith('89504e470d0a1a0a')) return 'png'
  if (h.startsWith('ffd8ff')) return 'jpeg'
  if (h.startsWith('47494638')) return 'gif'
  if (h.startsWith('52494646') && h.endsWith('57454250')) return 'webp'
  throw new Error('Choose a PNG, JPEG, WebP or GIF picture.')
}
export function packPictures(title: string, by: string, items: Picture[], notes: readonly unknown[] = [], privateFile = false) {
  const entries: Record<string, Uint8Array> = {}
  const pictures = items.map(({ data, ...p }) => {
    const entry = pictureKey(data, pictureType(data))
    entries[entry] = data
    return { ...p, entry, by }
  })
  const words = items.map((p) => [p.caption, p.note].filter(Boolean).join('\n')).join('\n\n')
  entries['set.json'] = strToU8(JSON.stringify({ format: 1, title, rev: 1, layout: 'one', pictures, notes, private: privateFile }))
  entries['preview.md'] = strToU8(words)
  return { bytes: zipSync(entries, { level: 1 }), words }
}

const imageEntry = /^pictures\/[a-f0-9]{64}\.(png|jpeg|gif|webp|avif)$/
export function entriesOf(bytes: Uint8Array, previewOnly = false) {
  let size = 0
  return unzipSync(bytes, {
    filter: (e) => {
      if (e.name !== 'preview.md' && (previewOnly || (e.name !== 'page.json' && e.name !== 'set.json' && e.name !== 'board.json' && e.name !== 'ops.jsonl' && !imageEntry.test(e.name))))
        return false
      size += e.originalSize
      if (size > (previewOnly ? 2 : 128) * 1024 * 1024) throw new Error('This archive is too large to preview.')
      return true
    }
  })
}
/** A stored page, sealed, and the parts a kit page keeps (undefined for any other page). */
export function unpackPage(bytes: Uint8Array): { html: string; parts: unknown } {
  const entries = entriesOf(bytes)
  const page = JSON.parse(strFromU8(entries['page.json']))
  if (typeof page.html !== 'string') throw new Error('This file has no page.')
  // Sealed again with stand-ins, then the pictures go back in: base64 of the file's own bytes, which no attribute can break out of.
  const light = page.html.replace(ENTRY, (_: string, hash: string, ext: string) => (entries['pictures/' + hash + '.' + ext] ? standIn(hash, ext) : ''))
  const html = sealedPage(light).html.replace(STAND_IN, (whole, ext: string, hash: string) => {
    const bytes = entries['pictures/' + hash + '.' + ext]
    return bytes ? 'data:image/' + ext + ';base64,' + Buffer.from(bytes).toString('base64') : whole
  })
  return { html, parts: page.parts }
}
