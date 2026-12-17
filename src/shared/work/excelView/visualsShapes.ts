import { fromDrawingColour, resolveColour, type OfficeTheme } from 'work-kit/format/theme'
import type { ExcelAnchor, SheetPart } from './types'
import { elements, first, unescapeXml } from './xml'
import { escapeText, grid, round, svg, yes, type Visuals } from './visualsCommon'

const px = (emu?: string) => round(Number(emu ?? 0) / 9525)
const validPx = (n: number) => Number.isFinite(n) && Math.abs(n) <= 100000
const field = (xml: string, key: string) => first(xml, key)?.inner

function corner(xml: string) {
  const row = Number(field(xml, 'row')),
    column = Number(field(xml, 'col'))
  const x = px(field(xml, 'colOff')),
    y = px(field(xml, 'rowOff'))
  if (
    Number.isInteger(row) &&
    row >= 0 &&
    row < 1048576 &&
    Number.isInteger(column) &&
    column >= 0 &&
    column < 16384 &&
    validPx(x) &&
    validPx(y)
  ) {
    return { row, column, x, y }
  }
  return undefined
}

function placement(xml: string, kind: string): ExcelAnchor | undefined {
  const pos = first(xml, 'pos')?.attrs
  const start =
    kind === 'absoluteAnchor' && pos
      ? { row: 0, column: 0, x: px(pos.x), y: px(pos.y) }
      : corner(field(xml, 'from') ?? '')
  if (!start || !validPx(start.x) || !validPx(start.y)) return
  if (kind === 'twoCellAnchor') {
    const end = corner(field(xml, 'to') ?? '')
    if (!end || end.row < start.row || end.column < start.column) return
    // A perfectly horizontal or vertical line still needs a visible frame.
    if (end.row === start.row && end.y === start.y) end.y++
    if (end.column === start.column && end.x === start.x) end.x++
    return { ...start, endRow: end.row, endColumn: end.column, endX: end.x, endY: end.y }
  }
  const ext = first(xml, 'ext')?.attrs
  const width = px(ext?.cx),
    height = px(ext?.cy)
  if (validPx(width) && validPx(height) && width >= 0 && height >= 0 && (width || height))
    return { ...start, width: Math.max(1, width), height: Math.max(1, height) }
  return undefined
}

// The grid places the two corners. The drawing's own extent sets the scale for text.
function size(state: Visuals, sheet: SheetPart, anchor: ExcelAnchor, transform: string) {
  const ext = first(transform, 'ext')?.attrs
  const ws = grid(state.ctx, sheet)
  let width = anchor.width ?? px(ext?.cx),
    height = anchor.height ?? px(ext?.cy)
  if (!width && anchor.endColumn != null) {
    width = (anchor.endX ?? 0) - (anchor.x ?? 0)
    for (let i = anchor.column; i < Math.min(anchor.column + 256, anchor.endColumn); i++)
      width += ws?.columnData?.[i]?.w ?? ws?.defaultColumnWidth ?? 64
  }
  if (!height && anchor.endRow != null) {
    height = (anchor.endY ?? 0) - (anchor.y ?? 0)
    for (let i = anchor.row; i < Math.min(anchor.row + 512, anchor.endRow); i++)
      height += ws?.rowData?.[i]?.h ?? ws?.defaultRowHeight ?? 20
  }
  if (width >= 0 && height >= 0 && width <= 8192 && height <= 8192 && (width || height))
    return { w: Math.max(1, width), h: Math.max(1, height) }
  return undefined
}

function colour(theme: OfficeTheme, xml: string | undefined, fallback: string) {
  if (!xml) return fallback
  if (first(xml, 'noFill')) return 'none'
  const scheme = first(xml, 'schemeClr')?.attrs.val
  const mod = first(xml, 'lumMod') ?? first(xml, 'shade')
  const off = first(xml, 'lumOff')
  const slot =
    scheme && /^(?:dk[12]|lt[12]|tx[12]|bg[12]|accent[1-6]|hlink|folHlink)$/.test(scheme)
      ? fromDrawingColour(scheme, mod && Number(mod.attrs.val), off && Number(off.attrs.val))
      : undefined
  const rgb = first(xml, 'srgbClr')?.attrs.val
  const value = rgb ? '#' + rgb : slot ? resolveColour(slot, theme) : ''
  if (!/^#[a-f\d]{6}$/i.test(value)) return fallback
  const alpha = Number(first(xml, 'alpha')?.attrs.val)
  return alpha >= 0 && alpha <= 100000
    ? value +
        Math.round((alpha * 255) / 100000)
          .toString(16)
          .padStart(2, '0')
    : value
}

// Presets are in a 100 × 100 local coordinate system. Only these paths can enter the SVG.
const paths = new Map(
  Object.entries({
    diamond: 'M50 0L100 50 50 100 0 50Z',
    triangle: 'M50 0L100 100H0Z',
    rtTriangle: 'M0 0L100 100H0Z',
    parallelogram: 'M20 0H100L80 100H0Z',
    trapezoid: 'M0 0H100L80 100H20Z',
    hexagon: 'M25 0H75L100 50 75 100H25L0 50Z',
    pentagon: 'M50 0L100 38 81 100H19L0 38Z',
    octagon: 'M29 0H71L100 29V71L71 100H29L0 71V29Z',
    chevron: 'M0 0H70L100 50 70 100H0L30 50Z',
    rightArrow: 'M0 25H60V0L100 50 60 100V75H0Z',
    leftArrow: 'M100 25H40V0L0 50 40 100V75H100Z',
    upArrow: 'M25 100V40H0L50 0 100 40H75V100Z',
    downArrow: 'M25 0V60H0L50 100 100 60H75V0Z',
    leftRightArrow: 'M0 50L30 0V25H70V0L100 50 70 100V75H30V100Z',
    star5: 'M50 0L62 38H100L69 62 81 100 50 76 19 100 31 62 0 38H38Z',
    plus: 'M33 0H67V33H100V67H67V100H33V67H0V33H33Z',
    line: 'M0 0L100 100',
    straightConnector1: 'M0 0L100 100',
    bentConnector2: 'M0 0H100V100',
    bentConnector3: 'M0 0H50V100H100'
  })
)

function geometry(preset: string, w: number, h: number) {
  switch (preset) {
    case 'rect':
    case 'flowChartProcess':
      return `<rect width="${w}" height="${h}"/>`
    case 'roundRect':
    case 'flowChartTerminator':
      return `<rect width="${w}" height="${h}" rx="${round(Math.min(w, h) / (preset === 'roundRect' ? 6 : 2))}"/>`
    case 'ellipse':
    case 'flowChartConnector':
      return `<ellipse cx="${w / 2}" cy="${h / 2}" rx="${w / 2}" ry="${h / 2}"/>`
    default: {
      const path = paths.get(preset === 'flowChartDecision' ? 'diamond' : preset)
      if (path)
        return `<path d="${path}" transform="scale(${w / 100} ${h / 100})" vector-effect="non-scaling-stroke"/>`
    }
  }
  return undefined
}

function textOf(body: string) {
  const paragraphs = elements(body, 'p', 129)
  return paragraphs
    .map((p) => {
      const parts = p.inner.split(/<(?:[\w.-]+:)?br\b[^>]*>/, 129)
      return parts
        .map((line) =>
          elements(line, 't', 256)
            .map((t) => unescapeXml(t.inner))
            .join('')
        )
        .join('\n')
    })
    .join('\n')
    .trim()
}

function textLayer(
  theme: OfficeTheme,
  body: string,
  style: string,
  text: string,
  w: number,
  h: number,
  box: boolean
) {
  const run = first(body, 'rPr') ?? first(body, 'defRPr')
  const font = Number(run?.attrs.sz) / 75
  const size = font >= 3 && font <= 400 ? round(font) : 14.67
  const ink = colour(theme, run?.inner, colour(theme, field(style, 'fontRef'), '#000000'))
  const props = first(body, 'bodyPr')?.attrs
  const align = first(body, 'pPr')?.attrs.algn ?? (box ? 'l' : 'ctr')
  const anchor = align === 'ctr' ? 'middle' : align === 'r' ? 'end' : 'start'
  const inset = Math.min(9.6, w / 10)
  const x = anchor === 'middle' ? w / 2 : anchor === 'end' ? w - inset : inset
  const chars = Math.max(1, Math.floor((w - 2 * inset) / (size * 0.48)))
  const lines: string[] = []
  for (let line of text.split('\n')) {
    while (props?.wrap !== 'none' && line.length > chars && lines.length < 128) {
      let cut = line.lastIndexOf(' ', chars)
      if (cut <= 0) cut = chars
      if (/[\ud800-\udbff]/.test(line[cut - 1]!)) cut++
      lines.push(line.slice(0, cut))
      line = line.slice(cut).trimStart()
    }
    lines.push(line)
    if (lines.length >= 128) break
  }
  const step = size * 1.18
  const space = Math.max(0, h - lines.length * step)
  const v = props?.anchor ?? (box ? 't' : 'ctr')
  const y =
    size + (v === 'ctr' ? space / 2 : v === 'b' ? Math.max(0, space - 4.8) : Math.min(4.8, space))
  const spans = lines
    .map((s, i) => `<tspan x="${round(x)}" y="${round(y + i * step)}">${escapeText(s)}</tspan>`)
    .join('')
  const markup = `<text fill="${ink}" font-family="Calibri, Arial, sans-serif" font-size="${size}" font-weight="${yes(run?.attrs.b) ? 700 : 400}" font-style="${yes(run?.attrs.i) ? 'italic' : 'normal'}" text-anchor="${anchor}" xml:space="preserve">${spans}</text>`
  return { markup, clipped: lines.length * step > h || lines.length >= 128 }
}

function draw(
  state: Visuals,
  sheet: SheetPart,
  xml: string,
  anchor: ExcelAnchor | undefined,
  grouped: boolean,
  controls: Set<string>
) {
  const nv = first(xml, 'cNvPr')?.attrs
  // The XML helper decodes Excel's _x0000_ escape into a NUL.
  const spid = first(xml, 'compatExt')?.attrs.spid?.replace(/^(?:_x0000_|\u0000)s/, '')
  if (yes(nv?.hidden) || (spid && controls.has(spid)) || (nv?.id && controls.has(nv.id))) return
  const box = yes(first(xml, 'cNvSpPr')?.attrs.txBox)
  const props = field(xml, 'spPr') ?? ''
  const xfrm = first(props, 'xfrm')
  const preset =
    first(props, 'prstGeom')?.attrs.prst ?? (box && !first(props, 'custGeom') ? 'rect' : '')
  const body = field(xml, 'txBody') ?? ''
  const text = textOf(body)
  const caption = text.slice(0, 4096)
  const name = (nv?.name || nv?.descr || preset || '').slice(0, 90)
  const label =
    (box ? 'Text box' : 'Shape') + (caption || name ? ' · ' + (caption || name).slice(0, 100) : '')
  const item = {
    sheet: sheet.name,
    kind: box ? ('text' as const) : ('shape' as const),
    anchor,
    caption,
    label
  }
  const partial = (detail: string) => state.emit({ ...item, limited: true, detail })
  if (grouped) return partial('Open Excel to see this shape in its group.')
  if (!anchor) return partial('The drawing has no usable position.')
  const dimensions = size(state, sheet, anchor, xfrm?.inner ?? '')
  if (!dimensions) return partial('The drawing has an invalid or oversized frame.')
  const { w, h } = dimensions
  const shape = geometry(preset, w, h)
  if (!shape)
    return partial(
      preset
        ? `Open Excel for the ${preset.slice(0, 60)} geometry.`
        : 'Open Excel for the custom shape path.'
    )

  const limitations: string[] = []
  if (text.length > caption.length) limitations.push('Long text shortened.')
  const vertical = first(body, 'bodyPr')?.attrs.vert
  if (vertical && vertical !== 'horz') limitations.push('Vertical text shown horizontally.')
  if (Number(xfrm?.attrs.rot)) limitations.push('Rotation omitted.')
  if (first(props, 'gd')) limitations.push('Uses the default shape proportions.')
  if (first(props, 'gradFill') || first(props, 'pattFill') || first(props, 'blipFill'))
    limitations.push('Gradient, pattern or picture fill omitted.')
  const style = field(xml, 'style') ?? ''
  const line = first(props, 'ln')
  const fill = props.split(/<(?:[\w.-]+:)?(?:ln|effectLst|effectDag)\b/, 1)[0]!
  if (first(line?.inner ?? '', 'headEnd') || first(line?.inner ?? '', 'tailEnd'))
    limitations.push('Line ends simplified.')
  const solid = colour(state.theme, fill, colour(state.theme, field(style, 'fillRef'), 'none'))
  const stroke = colour(
    state.theme,
    line?.inner,
    colour(state.theme, field(style, 'lnRef'), box || solid !== 'none' ? 'none' : '#000000')
  )
  const weight = Math.min(32, Math.max(0, px(line?.attrs.w) || 1))
  const flipX = yes(xfrm?.attrs.flipH),
    flipY = yes(xfrm?.attrs.flipV)
  const flip = `translate(${flipX ? w : 0} ${flipY ? h : 0}) scale(${flipX ? -1 : 1} ${flipY ? -1 : 1})`
  const layer = caption ? textLayer(state.theme, body, style, caption, w, h, box) : undefined
  if (layer?.clipped) limitations.push('Text may extend past the frame.')
  if (!layer && solid === 'none' && stroke === 'none')
    return partial('This shape has no visible solid fill or line.')
  const src = svg(
    w,
    h,
    `<g transform="${flip}" fill="${solid}" stroke="${stroke}" stroke-width="${weight}" stroke-linejoin="round">${shape}</g>${layer?.markup ?? ''}`
  )
  state.emit({
    ...item,
    src,
    overlay: true,
    ...(limitations.length && { limited: true, detail: limitations.join(' ') })
  })
}

export function drawings(state: Visuals, sheet: SheetPart, xml: string) {
  // A worksheet can declare the DrawingML namespace without using a drawing.
  const element = first(xml, 'drawing')
  if (!element) return
  const id = element.attrs['r:id']
  const rel = id && sheet.rels.get(id)
  if (!rel || rel.external || rel.type !== 'drawing') {
    state.emit({
      kind: 'warning',
      sheet: sheet.name,
      limited: true,
      label: rel && rel.external ? 'External drawing skipped.' : 'Missing worksheet drawing link.'
    })
    return
  }
  const drawing = state.ctx.text(rel.target)
  if (!drawing || drawing.length > state.drawingBytes) {
    state.emit({
      kind: 'warning',
      sheet: sheet.name,
      limited: true,
      label: drawing ? 'Drawing exceeds the display limit.' : 'Missing drawing part.'
    })
    return
  }
  state.drawingBytes -= drawing.length
  const controls = new Set(elements(xml, 'control', 4096).map((c) => c.attrs.shapeId ?? ''))
  for (const kind of ['twoCellAnchor', 'oneCellAnchor', 'absoluteAnchor']) {
    const anchors = elements(drawing, kind, 4097)
    if (anchors.length > 4096)
      state.emit({
        kind: 'warning',
        sheet: sheet.name,
        limited: true,
        label: 'Some drawing anchors exceed the display limit.'
      })
    for (const a of anchors) {
      if (!state.remaining) return
      const grouped = !!first(a.inner, 'grpSp')
      for (const tag of ['sp', 'cxnSp']) {
        const shapes = elements(a.inner, tag, grouped ? state.remaining : 1)
        if (!shapes.length) continue
        const anchor = placement(a.inner, kind)
        for (const shape of shapes) {
          if (!state.remaining) return
          if (shape.inner.length > 65536) {
            state.emit({
              kind: 'shape',
              sheet: sheet.name,
              anchor,
              limited: true,
              label: 'Shape too complex to display.'
            })
          } else draw(state, sheet, shape.inner, anchor, grouped, controls)
        }
      }
    }
  }
}
