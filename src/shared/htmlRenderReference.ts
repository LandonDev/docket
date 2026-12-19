/**
 * What an `html_render` result names and how tall its frame is (htmlRender.ts has the rest): pure, with nothing a
 * bundler must keep, so the transcript's first paint carries these alone.
 */

export const HTML_RENDER_TOOL_NAME = 'html_render'
export const HTML_PREVIEW_TOOL_NAME = 'html_preview'
export const HTML_RENDER_MIN_HEIGHT = 80
export const HTML_RENDER_MAX_HEIGHT = 2000
export const HTML_RENDER_MAX_TITLE_LENGTH = 200

/** What the `html_render` tool result carries so the renderer can show the page. */
export interface HtmlRenderReference {
  readonly sessionId: string
  readonly pageId: string
  readonly title: string
  /**
   * The agent's frame height in CSS pixels, and the cap on any measured height. A page published with no height
   * carries the largest, so its frame fits the page.
   */
  readonly height: number
  /** The kit's major version when the page was drawn from parts; absent for a page written by hand. */
  readonly kit?: number
  /**
   * `[width, contentHeight]` pairs main measured at publish, ascending by
   * width. Absent when measuring failed or timed out.
   */
  readonly heights?: ReadonlyArray<readonly [width: number, height: number]>
}

/**
 * The transcript column is 768px (`COLUMN_MAX_PX` in surfaces/transcriptOutlineModel.ts, docs/DESIGN.md "The
 * transcript"), so a page at full width gets 768px. Narrower windows shrink it.
 */
export const HTML_RENDER_COLUMN_WIDTH = 768

/** Frame widths main measures a page at, from a narrow window to the full column. */
export const HTML_RENDER_MEASURE_WIDTHS = [320, 400, 480, 560, 640, 704, 768] as const

const MAX_MEASURED_HEIGHTS = 24
const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/

function readMeasuredHeights(value: unknown) {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_MEASURED_HEIGHTS) {
    return undefined
  }
  const heights = value.flatMap((entry) =>
    Array.isArray(entry) &&
    entry.length === 2 &&
    Number.isInteger(entry[0]) &&
    entry[0] >= 1 &&
    entry[0] <= 10_000 &&
    typeof entry[1] === 'number' &&
    Number.isFinite(entry[1])
      ? [[entry[0] as number, clampHtmlRenderHeight(entry[1])] as const]
      : []
  )
  return heights.length === value.length
    ? [...heights].sort((left, right) => left[0] - right[0])
    : undefined
}

export function readHtmlRenderReference(value: unknown): HtmlRenderReference | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { sessionId, pageId, title, height, heights, kit } = value as Record<string, unknown>
  if (
    typeof sessionId !== 'string' ||
    !ID_PATTERN.test(sessionId) ||
    typeof pageId !== 'string' ||
    !ID_PATTERN.test(pageId) ||
    typeof title !== 'string' ||
    typeof height !== 'number' ||
    !Number.isFinite(height)
  ) {
    return undefined
  }
  const measured = readMeasuredHeights(heights)
  return {
    sessionId,
    pageId,
    title: title.trim().slice(0, HTML_RENDER_MAX_TITLE_LENGTH) || 'HTML',
    height: clampHtmlRenderHeight(height),
    ...(typeof kit === 'number' && Number.isInteger(kit) && kit > 0 && kit < 1000 ? { kit } : {}),
    ...(measured === undefined ? {} : { heights: measured })
  }
}

/** Whether two references show the same page at the same sizes. */
export function htmlRenderReferencesEqual(left: HtmlRenderReference, right: HtmlRenderReference) {
  return (
    left.sessionId === right.sessionId &&
    left.pageId === right.pageId &&
    left.title === right.title &&
    left.height === right.height &&
    (left.heights ?? []).length === (right.heights ?? []).length &&
    (left.heights ?? []).every(
      ([width, height], index) =>
        right.heights?.[index]?.[0] === width && right.heights[index][1] === height
    )
  )
}

// The taller of the heights measured at the nearest widths on each side. A
// breakpoint between two measured widths can make the page as tall as either.
export function measuredHeight(
  heights: NonNullable<HtmlRenderReference['heights']>,
  width: number
) {
  const above = heights.findIndex(([measuredWidth]) => measuredWidth >= width)
  const high = above === -1 ? heights.length - 1 : above
  const low = heights[high]![0] === width ? high : Math.max(0, high - 1)
  return Math.max(heights[low]![1], heights[high]![1])
}

/**
 * The frame height for a page at a frame width. It is the page's own reported
 * `contentHeight` when the renderer has one, else main's measurement for
 * that width. A page even a few pixels taller than its frame scrolls inside it
 * and takes the reader's scroll, so the frame fits the page. The agent's height
 * caps it only when it is below the page's height at the column width (the
 * agent asked for a scrolling frame) or when the page was never measured.
 */
export function htmlRenderFrameHeight(
  reference: HtmlRenderReference,
  width: number,
  contentHeight?: number
) {
  const heights = reference.heights
  if (heights === undefined || heights.length === 0) {
    return clampHtmlRenderHeight(Math.min(reference.height, contentHeight ?? reference.height))
  }
  const cap =
    measuredHeight(heights, HTML_RENDER_COLUMN_WIDTH) > reference.height
      ? reference.height
      : HTML_RENDER_MAX_HEIGHT
  return clampHtmlRenderHeight(Math.min(cap, contentHeight ?? measuredHeight(heights, width)))
}

/** A readable download name: the title without characters file systems reject. */
export function htmlRenderFileName(title: string) {
  const name = title
    .replace(/[\\/:*?"<>|\p{Cc}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)
    .trim()
  return `${name || 'Page'}.html`
}

export function clampHtmlRenderHeight(height: number): number {
  return Math.min(HTML_RENDER_MAX_HEIGHT, Math.max(HTML_RENDER_MIN_HEIGHT, Math.round(height)))
}
