import { ASSET_SCHEME } from './assets'
import { HOUSE_CSS } from './pageKit/base.css'

/**
 * Agent-authored HTML pages ("HTML renders", ported from T3 Code) are
 * self-contained documents an agent publishes into a thread with the
 * `html_render` app tool. Main stores each one under
 * `<userData>/html-renders/<sessionId>/<pageId>.html` with a small bootstrap
 * injected into its head; the renderer shows it in a sandboxed iframe and
 * hands it the active theme as CSS custom properties.
 */

// The reference and its heights live in htmlRenderReference.ts, which the transcript's first paint reads; this
// file's theme and guides (built by calls the bundler cannot drop) stay off it.
export * from './htmlRenderReference'
import { HTML_RENDER_COLUMN_WIDTH, HTML_RENDER_MAX_HEIGHT, HTML_RENDER_MIN_HEIGHT, type HtmlRenderReference } from './htmlRenderReference'

/**
 * The stored page's URL under the app's asset protocol. `host` is the
 * environment the thread lives on: the handler reads a page of its own
 * host from disk and fetches another host's over the peer link.
 */
export function htmlRenderPageUrl(
  reference: Pick<HtmlRenderReference, 'sessionId' | 'pageId'>,
  host?: string
) {
  const url = `${ASSET_SCHEME}://page/${reference.sessionId}/${reference.pageId}.html`
  return host ? `${url}?host=${encodeURIComponent(host)}` : url
}

// ── theme ────────────────────────────────────────────────────────────

export type HtmlRenderAppearance = 'dark' | 'light'

/** The app's own tokens, as resolved colours, that a page is themed from. */
export interface HtmlRenderTokens {
  readonly background: string
  readonly foreground: string
  /** The surfaces as index.css has them: a card, a muted fill, a hairline, a field's edge. */
  readonly card: string
  readonly muted: string
  readonly border: string
  readonly input: string
  /** The two quieter inks: muted for what supports, faint for what may be missed. */
  readonly mutedForeground: string
  readonly faintForeground: string
  /** The hairline on a picture. */
  readonly imageOutline: string
  readonly accent: string
  readonly link: string
  readonly success: string
  readonly warning: string
  readonly danger: string
  readonly info: string
  readonly violet: string
  readonly cyan: string
  readonly busy: string
  /** The app's four chart series and its one neutral series. */
  readonly chart1: string
  readonly chart2: string
  readonly chart3: string
  readonly chart4: string
  readonly chartNeutral: string
  readonly fontSans: string
  readonly fontMono: string
}

const FONT_SANS =
  'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Oxygen, Ubuntu, Cantarell, "Fira Sans", "Droid Sans", "Helvetica Neue", sans-serif'
const FONT_MONO =
  'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace'

/** index.css's values, for a page with no window to read them from (a
 *  preview's screenshot, a standalone file); htmlRender.test.ts holds every
 *  colour but `busy`, which has no token, equal to the app's. */
export const DEFAULT_TOKENS: Readonly<Record<HtmlRenderAppearance, HtmlRenderTokens>> = {
  dark: {
    background: 'oklch(0.195 0.003 270)',
    foreground: 'oklch(0.93 0.003 270)',
    card: 'oklch(0.225 0.004 270)',
    muted: 'oklch(0.275 0.004 270)',
    border: 'rgb(255 255 255 / 0.09)',
    input: 'rgb(255 255 255 / 0.12)',
    mutedForeground: 'oklch(0.68 0.006 270)',
    faintForeground: 'oklch(0.56 0.006 270)',
    imageOutline: 'rgb(255 255 255 / 0.1)',
    accent: 'hsl(211 92% 62%)',
    link: '#7dd3fc',
    success: '#34d399',
    warning: '#fbbf24',
    danger: '#f87171',
    info: '#60a5fa',
    violet: '#a78bfa',
    cyan: '#22d3ee',
    busy: '#f472b6',
    chart1: '#3987e5',
    chart2: '#d95926',
    chart3: '#199e70',
    chart4: '#c98500',
    chartNeutral: 'color-mix(in srgb, oklch(0.93 0.003 270) 30%, transparent)',
    fontSans: FONT_SANS,
    fontMono: FONT_MONO
  },
  light: {
    background: 'oklch(1 0 0)',
    foreground: 'oklch(0.2 0.012 264)',
    card: 'oklch(0.974 0.003 264)',
    muted: 'oklch(0.948 0.004 264)',
    border: 'rgb(15 23 42 / 0.1)',
    input: 'rgb(15 23 42 / 0.18)',
    mutedForeground: 'oklch(0.46 0.014 264)',
    faintForeground: 'oklch(0.58 0.012 264)',
    imageOutline: 'rgb(0 0 0 / 0.1)',
    accent: 'hsl(214 88% 44%)',
    link: 'hsl(214 90% 38%)',
    success: '#046c4e',
    warning: '#92450a',
    danger: '#b91c1c',
    info: '#1d4ed8',
    violet: '#7c3aed',
    cyan: '#0891b2',
    busy: '#db2777',
    chart1: '#2a78d6',
    chart2: '#de5a26',
    chart3: '#16966a',
    chart4: '#b47800',
    chartNeutral: 'color-mix(in srgb, oklch(0.2 0.012 264) 54%, transparent)',
    fontSans: FONT_SANS,
    fontMono: FONT_MONO
  }
}

/** The resolved theme the renderer hands an HTML render. */
export interface HtmlRenderTheme {
  readonly appearance: HtmlRenderAppearance
  readonly variables: Readonly<Record<string, string>>
}

const mix = (colour: string, percent: number, over = 'transparent') =>
  `color-mix(in srgb, ${colour} ${percent}%, ${over})`

/**
 * The type scale a page may use, as DESIGN.md has it: each size with its line.
 * A page names them as `var(--text-sm)` and `var(--leading-sm)`.
 */
export const HTML_RENDER_TYPE_SCALE = {
  xs: [12, 16],
  sm: [13, 20],
  base: [14, 22],
  lead: [15, 24],
  title: [16, 24]
} as const

/**
 * Maps the app's tokens to the variables HTML renders style against: the
 * app's own values, not mixes of the foreground. The names are the ones T3
 * documents, so agents' habits transfer; every name an older page used stays.
 */
export function htmlRenderTheme(
  tokens: HtmlRenderTokens,
  appearance: HtmlRenderAppearance
): HtmlRenderTheme {
  const fg = tokens.foreground
  const bg = tokens.background
  const type = Object.fromEntries(
    Object.entries(HTML_RENDER_TYPE_SCALE).flatMap(([name, [size, line]]) => [
      [`--text-${name}`, `${size}px`],
      [`--leading-${name}`, `${line}px`]
    ])
  )
  return {
    appearance,
    variables: {
      '--background': bg,
      '--foreground': fg,
      '--muted': tokens.muted,
      '--muted-foreground': tokens.mutedForeground,
      '--faint-foreground': tokens.faintForeground,
      '--card': tokens.card,
      '--card-foreground': fg,
      '--border': tokens.border,
      '--input': tokens.input,
      '--ring': tokens.accent,
      '--primary': fg,
      '--primary-foreground': bg,
      '--accent': tokens.accent,
      '--accent-foreground': '#fff',
      '--link': tokens.link,
      '--destructive': tokens.danger,
      '--warning': tokens.warning,
      '--success': tokens.success,
      '--info': tokens.info,
      '--code-background': tokens.muted,
      '--chart-1': tokens.chart1,
      '--chart-2': tokens.chart2,
      '--chart-3': tokens.chart3,
      '--chart-4': tokens.chart4,
      // Two more for a page that names them; the app's charts stop at four.
      '--chart-5': tokens.violet,
      '--chart-6': tokens.cyan,
      '--chart-neutral': tokens.chartNeutral,
      '--add-bg': mix(tokens.success, 14),
      '--del-bg': mix(tokens.danger, 12),
      '--image-outline': tokens.imageOutline,
      '--radius': '8px',
      '--radius-sm': '4px',
      '--radius-xl': '12px',
      ...type,
      '--font-sans': tokens.fontSans,
      '--font-mono': tokens.fontMono
    }
  }
}

/** Every variable `htmlRenderTheme` sets, for the guide and the tests. */
export const HTML_RENDER_THEME_VARIABLES = Object.keys(
  htmlRenderTheme(DEFAULT_TOKENS.dark, 'dark').variables
)

// ── MCP Apps messages ────────────────────────────────────────────────

// The bridge between a render and its frame speaks the MCP Apps protocol
// (JSON-RPC over postMessage): https://github.com/modelcontextprotocol/ext-apps
const HOST_CONTEXT_CHANGED_METHOD = 'ui/notifications/host-context-changed'
const OPEN_LINK_METHOD = 'ui/open-link'
const SIZE_CHANGED_METHOD = 'ui/notifications/size-changed'
/** temp-code's own notification: Escape pressed inside a framed page, which the frame's document never sees. */
export const KEY_ESCAPE_METHOD = 'tc/escape'

/** A kit page asks its frame to copy a code block's text (pageKit/runtime.ts); the frame does it only on his press. */
export const HTML_RENDER_COPY_METHOD = 'tc/copy'
/** A kit page asks its frame to open its pictures large, at the one he pressed. */
export const HTML_RENDER_PICTURE_METHOD = 'tc/open-picture'
const MAX_COPY = 1_000_000
const MAX_PICTURES = 60
const PICTURE_DATA = /^data:image\/(?:png|jpeg|gif|webp|avif|bmp|svg\+xml)[;,]/i

function request(data: unknown, method: string): { id: string | number; params: Record<string, unknown> } | undefined {
  if (typeof data !== 'object' || data === null) return undefined
  const { jsonrpc, id, method: m, params } = data as Record<string, unknown>
  if (jsonrpc !== '2.0' || m !== method || (typeof id !== 'string' && typeof id !== 'number')) return undefined
  return typeof params === 'object' && params !== null ? { id, params: params as Record<string, unknown> } : undefined
}

/** A page's `tc/copy` request, if `data` is one with words to copy. */
export function readHtmlRenderCopyRequest(data: unknown): { readonly id: string | number; readonly text: string } | undefined {
  const r = request(data, HTML_RENDER_COPY_METHOD)
  const text = r?.params.text
  return r && typeof text === 'string' && text.length > 0 && text.length <= MAX_COPY ? { id: r.id, text } : undefined
}

/** A page's `tc/open-picture` request: its pictures (inlined, so each a data URL of a picture), the one pressed,
 *  and that picture's box in the page. Anything else in it is dropped; a picture that is no data URL is refused. */
export function readHtmlRenderPictureRequest(data: unknown):
  | { readonly id: string | number; readonly pictures: readonly { src: string; name: string }[]; readonly index: number; readonly rect?: { x: number; y: number; width: number; height: number } }
  | undefined {
  const r = request(data, HTML_RENDER_PICTURE_METHOD)
  if (!r || !Array.isArray(r.params.pictures) || r.params.pictures.length === 0 || r.params.pictures.length > MAX_PICTURES) return undefined
  const pictures: { src: string; name: string }[] = []
  for (const p of r.params.pictures as unknown[]) {
    const { src, name } = (typeof p === 'object' && p !== null ? p : {}) as Record<string, unknown>
    if (typeof src !== 'string' || !PICTURE_DATA.test(src)) return undefined
    pictures.push({ src, name: typeof name === 'string' && name.trim() ? name.slice(0, 300) : 'Picture' })
  }
  const index = r.params.index
  const box = r.params.rect as Record<string, unknown> | undefined
  const rect = box && [box.x, box.y, box.width, box.height].every((v) => typeof v === 'number' && Number.isFinite(v)) ? { x: box.x as number, y: box.y as number, width: box.width as number, height: box.height as number } : undefined
  return { id: r.id, pictures, index: typeof index === 'number' && Number.isInteger(index) && index >= 0 && index < pictures.length ? index : 0, rect }
}

/** The content height in a framed render's `ui/notifications/size-changed` notification. */
export function readHtmlRenderContentHeight(data: unknown): number | undefined {
  if (typeof data !== 'object' || data === null) return undefined
  const { jsonrpc, method, params } = data as Record<string, unknown>
  if (jsonrpc !== '2.0' || method !== SIZE_CHANGED_METHOD) return undefined
  const height =
    typeof params === 'object' && params !== null
      ? (params as { height?: unknown }).height
      : undefined
  return typeof height === 'number' && Number.isFinite(height) && height > 0 ? height : undefined
}

/** A render's `ui/open-link` request, if `data` is one with an http(s) URL. */
export function readHtmlRenderLinkRequest(
  data: unknown
): { readonly id: string | number; readonly url: string } | undefined {
  if (typeof data !== 'object' || data === null) return undefined
  const { jsonrpc, id, method, params } = data as Record<string, unknown>
  if (jsonrpc !== '2.0' || method !== OPEN_LINK_METHOD) return undefined
  if (typeof id !== 'string' && typeof id !== 'number') return undefined
  const url =
    typeof params === 'object' && params !== null ? (params as { url?: unknown }).url : undefined
  return typeof url === 'string' && /^https?:\/\//i.test(url) ? { id, url } : undefined
}

/** Whether `data` is a framed page's `tc/escape` notification. */
export function readHtmlRenderEscape(data: unknown): boolean {
  if (typeof data !== 'object' || data === null) return false
  const { jsonrpc, method } = data as Record<string, unknown>
  return jsonrpc === '2.0' && method === KEY_ESCAPE_METHOD
}

/** The empty result the frame sends back for a render's request. */
export function htmlRenderResult(id: string | number) {
  return { jsonrpc: '2.0', id, result: {} } as const
}

const THEME_FRAGMENT_KEY = 'tc-theme'

/** URL fragment that hands a render its theme before first paint. */
export function htmlRenderThemeFragment(theme: HtmlRenderTheme): string {
  return `#${THEME_FRAGMENT_KEY}=${encodeURIComponent(JSON.stringify(theme))}`
}

/** The `host-context-changed` notification the frame posts into a mounted render when the theme changes. */
export function htmlRenderThemeMessage(theme: HtmlRenderTheme) {
  return {
    jsonrpc: '2.0',
    method: HOST_CONTEXT_CHANGED_METHOD,
    params: { theme: theme.appearance, styles: { variables: theme.variables } }
  } as const
}

// ── bootstrap ────────────────────────────────────────────────────────

// The frame scrolls a page taller than itself, but a scrollbar inside the
// reply reads as a box within the thread, so it stays hidden.
const BASE_CSS =
  'html{background:var(--background);color:var(--foreground);font-family:var(--font-sans);font-size:14px;line-height:1.5715;-webkit-font-smoothing:antialiased;-webkit-text-size-adjust:100%;scrollbar-width:none}' +
  'html::-webkit-scrollbar{display:none}body{margin:0}code,kbd,pre,samp{font-family:var(--font-mono)}'

function rootRule(theme: HtmlRenderTheme): string {
  const declarations = Object.entries(theme.variables)
    .map(([name, value]) => `${name}:${value};`)
    .join('')
  return `:root{color-scheme:${theme.appearance};${declarations}}`
}

// The page's own copy of each theme's variables. A frame sends its theme, and the bootstrap lays it over these,
// so a variable a sender does not know (an older app on another computer, the phone before its update) still
// has a value.
const BUILT_IN = JSON.stringify({
  dark: htmlRenderTheme(DEFAULT_TOKENS.dark, 'dark').variables,
  light: htmlRenderTheme(DEFAULT_TOKENS.light, 'light').variables
}).replaceAll('<', '\\u003c')

// Runs synchronously in <head>, before the page's own styles and body, so the
// first paint is already themed. It rewrites its own <style> element rather
// than setting inline properties, so a page's later `:root` rules still win,
// then drops the fragment so a page's own hash routing never sees it. A link
// the reader clicks to another page never replaces the page inside the thread:
// a framed page asks its frame to open it, and a top-level page opens it as
// a new window. A framed page also reports its content height, measured as
// main measures it, so its frame can fit the page, and passes Escape up once
// every handler has had it, unless the page took it (preventDefault). It
// listens in the capture phase, so a control's stopPropagation cannot hide it.
const BOOTSTRAP_SCRIPT = `(function(){var s=document.getElementById("tc-theme"),n=0;if(!s)return;var b=${JSON.stringify(BASE_CSS)},D=${BUILT_IN};function a(t){if(!t||typeof t!=="object"||!t.variables||typeof t.variables!=="object")return;var l=t.appearance==="light"?"light":"dark",v={},k,c=":root{color-scheme:"+l+";";for(k in D[l])v[k]=D[l][k];for(k in t.variables)v[k]=t.variables[k];for(k in v){if(/^--[a-z0-9-]+$/.test(k))c+=k+":"+String(v[k]).replace(/[;{}<>]/g,"")+";";}s.textContent=c+"}"+b;}try{var m=/[#&]${THEME_FRAGMENT_KEY}=([^&]*)/.exec(location.hash);if(m){a(JSON.parse(decodeURIComponent(m[1])));history.replaceState(history.state,"",location.pathname+location.search);}}catch(e){}window.addEventListener("message",function(e){var d=e.data,p=d&&d.params;if(d&&d.jsonrpc==="2.0"&&d.method===${JSON.stringify(HOST_CONTEXT_CHANGED_METHOD)}&&p&&p.styles)a({appearance:p.theme,variables:p.styles.variables});});document.addEventListener("click",function(e){var l=e.isTrusted?e.composedPath().find(function(t){return t&&t.matches&&t.matches("a[href]");}):null,u;if(!l)return;try{u=new URL(l.getAttribute("href"),document.baseURI);}catch(x){return;}if(!/^https?:$/.test(u.protocol)||u.href.split("#")[0]===location.href.split("#")[0])return;if(window.parent!==window){e.preventDefault();window.parent.postMessage({jsonrpc:"2.0",id:"tc-link-"+(++n),method:${JSON.stringify(OPEN_LINK_METHOD)},params:{url:u.href}},"*");}else{l.setAttribute("target","_blank");l.setAttribute("rel","noopener");}},true);if(window.parent!==window){window.addEventListener("keydown",function(e){if(e.key==="Escape")setTimeout(function(){if(!e.defaultPrevented)window.parent.postMessage({jsonrpc:"2.0",method:${JSON.stringify(KEY_ESCAPE_METHOD)}},"*");},0);},true);var h,o,z=function(){var r=document.documentElement,v=Math.ceil(r.scrollHeight>r.clientHeight?r.scrollHeight:r.getBoundingClientRect().height);if(v===h)return;h=v;window.parent.postMessage({jsonrpc:"2.0",method:${JSON.stringify(SIZE_CHANGED_METHOD)},params:{height:v}},"*");};if(window.ResizeObserver){o=new ResizeObserver(z);o.observe(document.documentElement);}document.addEventListener("DOMContentLoaded",function(){if(o&&document.body)o.observe(document.body);z();});window.addEventListener("load",z);}})();`

function bootstrapMarkup(markup: string): string {
  const dark = htmlRenderTheme(DEFAULT_TOKENS.dark, 'dark')
  const light = htmlRenderTheme(DEFAULT_TOKENS.light, 'light')
  // Without a frame-provided theme (a saved copy opened in a browser, the
  // preview window without a fragment) the page follows the OS appearance.
  const defaultCss = `${rootRule(dark)}@media (prefers-color-scheme: light){${rootRule(light)}}${BASE_CSS}`
  return [
    /<meta\s[^>]*charset/i.test(markup.slice(0, 4096)) ? '' : '<meta charset="utf-8">',
    /<meta\s[^>]*name\s*=\s*["']?viewport/i.test(markup)
      ? ''
      : '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<style id="tc-theme">${defaultCss}</style>`,
    `<style id="tc-house">${HOUSE_CSS}</style>`,
    `<script>${BOOTSTRAP_SCRIPT}</script>`
  ].join('')
}

// Comments, raw text, and template contents are blanked to the same length,
// so offsets still line up and inert tags cannot receive the bootstrap.
const blankNonMarkup = (html: string) => {
  const scan = html.replace(
    /<!--[\s\S]*?(?:-->|$)|<(script|style|textarea|title|xmp|iframe|noembed|noframes|noscript)\b[\s\S]*?(?:<\/\1\s*>|$)|<plaintext\b[\s\S]*$/gi,
    (match) => ' '.repeat(match.length)
  )
  const parts: string[] = []
  let depth = 0
  let start = 0
  let at = 0
  for (const match of scan.matchAll(/<(\/?)template(?:\s[^>]*)?\/?>/gi)) {
    if (!match[1]) {
      if (depth++ === 0) start = match.index
    } else if (depth > 0 && --depth === 0) {
      const end = match.index + match[0].length
      parts.push(scan.slice(at, start), ' '.repeat(end - start))
      at = end
    }
  }
  if (depth > 0) {
    parts.push(scan.slice(at, start), ' '.repeat(scan.length - start))
    at = scan.length
  }
  parts.push(scan.slice(at))
  return parts.join('')
}

/** The Escape relay alone (the bootstrap's own keydown handler, word for
 *  word): a page saved before the bootstrap carried it gets this at serve
 *  time, so Escape inside its frame still reaches the viewer. */
export const ESCAPE_SCRIPT = `<script id="tc-escape">(function(){if(window.parent===window)return;window.addEventListener("keydown",function(e){if(e.key==="Escape")setTimeout(function(){if(!e.defaultPrevented)window.parent.postMessage({jsonrpc:"2.0",method:${JSON.stringify(KEY_ESCAPE_METHOD)}},"*");},0);},true);})();</script>`

/**
 * A stored page with the Escape relay: the page as it is when it already
 * relays Escape (the full bootstrap, or this relay), else with the relay
 * inserted before </head>, else before </body>, else prepended, through the
 * same scan the bootstrap uses so a tag inside a comment or a script is
 * never taken for the document's.
 */
export function withEscapeRelay(html: string): string {
  if (html.includes('id="tc-escape"') || html.includes(KEY_ESCAPE_METHOD)) return html
  const scan = blankNonMarkup(html)
  const headClose = /<\/head\s*>/i.exec(scan)
  if (headClose) return html.slice(0, headClose.index) + ESCAPE_SCRIPT + html.slice(headClose.index)
  const bodyClose = /<\/body\s*>/i.exec(scan)
  if (bodyClose) return html.slice(0, bodyClose.index) + ESCAPE_SCRIPT + html.slice(bodyClose.index)
  return ESCAPE_SCRIPT + html
}

/**
 * Inserts the theme bootstrap at the start of the document head, so a page's
 * own styles and scripts come after it.
 */
export function injectHtmlRenderBootstrap(html: string): string {
  const scan = blankNonMarkup(html)
  const markup = bootstrapMarkup(scan)
  const headOpen = /<head(?:\s[^>]*)?>/i.exec(scan)
  if (headOpen) {
    const at = headOpen.index + headOpen[0].length
    return html.slice(0, at) + markup + html.slice(at)
  }
  const htmlOpen = /<html(?:\s[^>]*)?>/i.exec(scan)
  if (htmlOpen) {
    const at = htmlOpen.index + htmlOpen[0].length
    return `${html.slice(0, at)}<head>${markup}</head>${html.slice(at)}`
  }
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html)
  if (doctype) {
    const at = doctype[0].length
    return `${html.slice(0, at)}<head>${markup}</head>${html.slice(at)}`
  }
  return `<!doctype html><head>${markup}</head>${html}`
}

// ── tool descriptions (shared with scripts/app-mcp-bridge.mjs by copy; a test keeps them equal) ──
// They load in every thread's first request, so they say what a thread needs to start; the rules for a page
// written by hand come with its first result (FREE_PAGE_GUIDE, src/shared/pageKit/guide.ts).

export const HTML_PREVIEW_TOOL_DESCRIPTION = `Draw a page in the app's hidden window and get back a picture of it, its contentHeight, its console output and what the host's check of it found. It takes parts, html or path as html_render does. Use it when you need to see a page; html_render does not need it first.`

export const HTML_RENDER_TOOL_DESCRIPTION = `Show a page inline in this thread, above your final reply; call it before writing that reply. The reader sees the page, so the reply must not announce it or restate it: add only what it doesn't say. Pass parts, the page as data: a list of text, heading, pictures, table, facts, scores, callout, chart, steps, timeline, compare, checklist, board, code, diff, fold and tabs that the host draws in Docket's look; page_guide gives each part's fields. Pass html, one self-contained document, only when no part fits; the host styles its bare tags and the first result gives the rules. path names a .json (parts) or .html file you wrote, to send a page once. Local pictures are absolute paths. The frame fits the page; the result says what the host's check found.`

export const PAGE_GUIDE_TOOL_NAME = 'page_guide'

export const PAGE_GUIDE_TOOL_DESCRIPTION = `The fields of each part html_render draws, with examples; part names one. With free: true, the rules for a page written as HTML.`

export const HTML_TOOL_PARAMS = {
  parts: 'The page as data: a list of parts (page_guide lists them).',
  html: 'A complete, self-contained HTML document, when no part fits.',
  path: 'The absolute path of a .json file of parts or a .html file, in place of parts or html.',
  width: `Viewport width in CSS pixels, 240-1600. Defaults to ${HTML_RENDER_COLUMN_WIDTH}, the reply column; 320 is the narrowest it gets.`,
  appearance: 'Theme to preview. Defaults to dark.',
  title: 'Short name for the page.',
  height: `Leave it out and the frame fits the page. A height in CSS pixels, ${HTML_RENDER_MIN_HEIGHT}-${HTML_RENDER_MAX_HEIGHT}, below the page's own makes it scroll inside the frame.`,
  part: 'One part to describe: text, heading, pictures, table, facts, scores, callout or chart.',
  free: 'true for the rules of a page written as HTML.'
} as const

/** What `html_render` tells the agent after the page is up. */
export const HTML_RENDER_SHOWN_MESSAGE =
  "Shown to the reader above your reply. Don't mention or describe the page; reply with only what it doesn't already say."
