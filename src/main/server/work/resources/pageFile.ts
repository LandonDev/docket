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

const pictureKey = (bytes: Uint8Array, ext: string) => 'pictures/' + createHash('sha256').update(bytes).digest('hex') + '.' + ext
export function packPage(title: string, source: string, parts?: unknown) {
  const entries: Record<string, Uint8Array> = {}
  const { html, words } = sealedPage(source)
  const body = html.replace(/data:image\/(png|jpeg|gif|webp|avif);base64,([a-z0-9+/=]+)/gi, (_, ext: string, data: string) => {
    const bytes = Buffer.from(data, 'base64')
    const key = pictureKey(bytes, ext.toLowerCase())
    entries[key] = bytes
    return 'tc-entry:' + key
  })
  const kit = partsWithEntries(parts, body)
  entries['page.json'] = strToU8(JSON.stringify({ format: 1, title, html: body, ...(kit ? { parts: kit } : {}) }))
  entries['preview.md'] = strToU8(words)
  return { bytes: zipSync(entries, { level: 1 }), words, kit: kit !== null }
}
/**
 * A kit page's parts kept with it, so a guest link can draw the page again from them and never from markup a model
 * wrote (docs/agents/resources.md "Share"). Each picture's path becomes its entry (`/tc-entry/pictures/<sha>.<ext>`),
 * taken in order from the drawn page's own pictures; a page whose pictures do not line up keeps no parts.
 */
function partsWithEntries(parts: unknown, body: string): unknown[] | null {
  if (!Array.isArray(parts)) return null
  const keys = [...body.matchAll(/<img src="tc-entry:(pictures\/[a-f0-9]{64}\.(?:png|jpeg|gif|webp|avif))"/g)].map((m) => m[1])
  const drawn = (body.match(/<img\b/g) ?? []).length
  let i = 0
  try {
    const out = structuredClone(parts) as unknown[]
    for (const part of out) {
      const pictures = (part as { kind?: unknown; pictures?: unknown })?.kind === 'pictures' ? (part as { pictures: unknown }).pictures : null
      if (!Array.isArray(pictures)) continue
      for (const p of pictures) {
        if (!p || typeof p !== 'object' || i >= keys.length) return null
        ;(p as { src: string }).src = '/tc-entry/' + keys[i++]
      }
    }
    return i === keys.length && i === drawn ? out : null
  } catch {
    return null
  }
}

/** A picture of a kit page's parts, by its entry. */
export const PART_ENTRY = /^\/tc-entry\/(pictures\/[a-f0-9]{64}\.(?:png|jpeg|gif|webp|avif))$/

/**
 * What a guest link needs of a page or picture set, read in the archive worker: its own JSON and the pictures it
 * names, refused as too large past `max` bytes of pictures. Nothing else of the file leaves the worker.
 */
export function shareEntries(bytes: Uint8Array, kind: 'page' | 'pictures', max: number): { json: string; images: Record<string, Uint8Array> } | { tooLarge: true } {
  const entries = entriesOf(bytes)
  const raw = entries[kind === 'page' ? 'page.json' : 'set.json']
  if (!raw) throw new Error('This file cannot be read.')
  const json = strFromU8(raw)
  const doc = JSON.parse(json)
  const named = new Set<string>()
  if (kind === 'pictures') {
    for (const p of Array.isArray(doc?.pictures) ? doc.pictures : []) if (typeof p?.entry === 'string' && imageEntry.test(p.entry)) named.add(p.entry)
  } else {
    for (const part of Array.isArray(doc?.parts) ? doc.parts : [])
      for (const p of part?.kind === 'pictures' && Array.isArray(part.pictures) ? part.pictures : []) {
        const m = typeof p?.src === 'string' ? PART_ENTRY.exec(p.src) : null
        if (m) named.add(m[1])
      }
  }
  const images: Record<string, Uint8Array> = {}
  let size = 0
  for (const key of named) {
    const got = entries[key]
    if (!got) continue
    size += got.byteLength
    if (size > max) return { tooLarge: true }
    images[key] = got
  }
  return { json, images }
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
      if (e.name !== 'preview.md' && (previewOnly || (e.name !== 'page.json' && e.name !== 'set.json' && !imageEntry.test(e.name))))
        return false
      size += e.originalSize
      if (size > (previewOnly ? 2 : 128) * 1024 * 1024) throw new Error('This archive is too large to preview.')
      return true
    }
  })
}
export function unpackPage(bytes: Uint8Array) {
  const entries = entriesOf(bytes)
  const page = JSON.parse(strFromU8(entries['page.json']))
  if (typeof page.html !== 'string') throw new Error('This file has no page.')
  const html = page.html.replace(
    /tc-entry:(pictures\/[a-f0-9]{64}\.(png|jpeg|gif|webp|avif))/g,
    (_: string, key: string, ext: string) =>
      entries[key] ? 'data:image/' + ext + ';base64,' + Buffer.from(entries[key]).toString('base64') : ''
  )
  return sealedPage(html).html
}
// A copy or a rename outside the app must not turn private proof into indexed text.
export function privateSet(bytes: Uint8Array) {
  const set = unzipSync(bytes, { filter: (e) => e.name === 'set.json' && e.originalSize <= 2 * 1024 * 1024 })['set.json']
  return !set || JSON.parse(strFromU8(set)).private === true
}
