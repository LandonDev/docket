import { imageSize } from '../../../../node_modules/work-kit/src/sheet/objects/image'
import { attrs, elements, first, unescapeXml, type Rel } from './xml'
import type { ExcelItem, SheetPart } from './types'
import { address, type Visuals } from './visualsCommon'

const index = (v?: string) => (v && /^\d{1,9}$/.test(v) ? Number(v) : -1)
const omitted = (detail: string) => ({ limited: true, detail })
const missing = omitted('The saved cell image or its link is missing.')
type Picture = Pick<ExcelItem, 'limited' | 'detail' | 'src' | 'overlay'>

function raster(state: Visuals, link?: Rel): Picture {
  if (!link || link.type !== 'image') return missing
  if (link.external || /[:\\?#]|(^|\/)\.\.?(\/|$)|^\/|\/\//.test(link.target))
    return omitted('External cell image skipped.')
  if (state.media <= 0) return omitted('Cell images reached the workbook size limit.')
  let data
  try {
    data = state.ctx.bytes(link.target)
  } catch {
    return omitted('Could not read the embedded image within the workbook limits.')
  }
  if (!data) return missing
  state.media -= data.length
  const size = imageSize(data)
  if (!size) return omitted('Unsupported or damaged cell image. Only raster images can be shown.')
  const pixels = size.width * size.height
  if (
    state.media < 0 ||
    data.length > 4 * 1024 * 1024 ||
    pixels > 16000000 ||
    pixels > state.pixels
  )
    return omitted('The embedded image exceeds the display size limit.')
  state.pixels -= pixels
  let binary = ''
  for (let i = 0; i < data.length; i += 8192)
    binary += String.fromCharCode(...data.subarray(i, i + 8192))
  return { src: `data:${size.type};base64,${btoa(binary)}`, overlay: true }
}

// vm selects a one-based metadata block. Both the
// structure's field order and every intermediate index can vary independently.
export function cellImages(state: Visuals) {
  const { ctx } = state
  const workbook =
    [...ctx.rels('').values()].find((r) => !r.external && r.type === 'officeDocument')?.target ??
    'xl/workbook.xml'
  const parts = new Map<string, string>()
  for (const rel of ctx.rels(workbook).values()) {
    if (!rel.external) parts.set(rel.type, rel.target)
  }
  const read = (type: string) => {
    const part = parts.get(type)
    return part ? (ctx.text(part) ?? '') : ''
  }
  if (!parts.has('rdRichValue') && !parts.has('richValueRel')) return
  const metadata = read('sheetMetadata')
  const type =
    elements(metadata, 'metadataType', 256).findIndex((t) => t.attrs.name === 'XLRICHVALUE') + 1
  const future = elements(metadata, 'futureMetadata', 256).find(
    (t) => t.attrs.name === 'XLRICHVALUE'
  )
  const entries = (xml: string, tag: string) => elements(xml, tag, 16384)
  const rich = entries(future?.inner ?? '', 'bk').map((b) => index(first(b.inner, 'rvb')?.attrs.i))
  const values = entries(first(metadata, 'valueMetadata')?.inner ?? '', 'bk').map((b) => {
    const rc = elements(b.inner, 'rc', 64).find((r) => type && index(r.attrs.t) === type)
    return rc && rich[index(rc.attrs.v)]
  })
  const structures = entries(read('rdRichValueStructure'), 's').map((s) => {
    const keys = elements(s.inner, 'k', 256).map((k) => k.attrs.n)
    return {
      kind: s.attrs.t,
      id: keys.indexOf('_rvRel:LocalImageIdentifier'),
      alt: keys.indexOf('Text')
    }
  })
  const records = entries(read('rdRichValue'), 'rv').map((rv) => {
    const structure = structures[index(rv.attrs.s)]
    if (!structure || structure.kind !== '_localImage') return { kind: structure?.kind }
    const fields = elements(rv.inner, 'v', 256)
    return {
      kind: structure.kind,
      image: index(fields[structure.id]?.inner.trim()),
      alt: unescapeXml(fields[structure.alt]?.inner.slice(0, 512) ?? '')
    }
  })
  const ids = entries(read('richValueRel'), 'rel').map((r) => r.attrs['r:id'])
  const relPart = parts.get('richValueRel')
  const links = relPart && ctx.rels(relPart)
  const cache = new Map<string, Picture>()
  return (sheet: SheetPart, xml: string) => {
    // Only parse start tags with value metadata. No array of worksheet cells.
    for (const match of xml.matchAll(/<(?:[\w.-]+:)?c\s[^<>]*/g)) {
      if (!state.remaining) return
      if (!/\svm\s*=/.test(match[0])) continue
      const cell = attrs(match[0])
      const record = records[values[index(cell.vm) - 1] ?? -1]
      if (record?.kind && !/image/i.test(record.kind)) continue
      const anchor = address(cell.r ?? '')
      const item = {
        kind: 'image' as const,
        sheet: sheet.name,
        anchor,
        label: record?.alt ? `Cell image · ${record.alt}` : 'Cell image'
      }
      if (!anchor || !record?.kind) {
        state.emit({ ...item, ...omitted('Could not match the cell to its saved rich data.') })
        continue
      }
      if (record.kind !== '_localImage') {
        state.emit({ ...item, ...omitted('Only embedded cell images can be shown.') })
        continue
      }
      const id = ids[record.image ?? -1]
      const link = id && links ? links.get(id) : undefined
      let picture = id ? cache.get(id) : undefined
      if (!picture) {
        picture = raster(state, link)
        if (id) cache.set(id, picture)
      }
      state.emit({ ...item, ...picture })
    }
  }
}
