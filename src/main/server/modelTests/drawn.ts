import { posix } from 'node:path'
import { KEY_ESCAPE_METHOD } from '@shared/htmlRender'
import { MADE_KEY_METHOD, MADE_WEB_METHOD } from '@shared/modelTests'

/**
 * A page a model made, as the judging pane draws it (docs/agents/model-tests.md
 * "What it made"). Three things are done to its text, on this host, before a
 * window ever has it:
 *
 *  - names go. Words he reads are scrubbed as a reply is; a script, a style and
 *    a tag's own parts by the rule for code, so the page still runs.
 *  - the files it names beside it go in as data, since the fence fetches nothing.
 *  - the fence goes first in it: nothing from the web, nothing sent, whatever
 *    its own rules say. The frame (HtmlRenderDocument) keeps it from the app.
 */

/** Its own scripts and styles run, its data shows, and nothing is fetched or sent. */
export const MADE_POLICY =
  "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' data: blob:; style-src 'unsafe-inline' data:; img-src data: blob:; font-src data:; media-src data: blob:; worker-src blob:; connect-src data: blob:; base-uri 'none'; form-action 'none'"

/**
 * What a judged page says to its frame: the arrow keys and Escape it did not use itself (its frame has the keyboard
 * once he presses in it), and, for a file with no house script of its own, its height. The first thing the fence keeps out of it is said once, so he knows the page is
 * short of it. A press on a link in such a file goes nowhere.
 */
const script = (own: boolean): string =>
  `<script>(function(){if(window.parent===window)return;var w=0;function s(m,p){window.parent.postMessage({jsonrpc:"2.0",method:m,params:p},"*");}` +
  `document.addEventListener("securitypolicyviolation",function(e){if(!w&&/^(https?|wss?):/.test(e.blockedURI)){w=1;s(${JSON.stringify(MADE_WEB_METHOD)});}});` +
  `window.addEventListener("keydown",function(e){var k=e.key,t=e.composedPath()[0];if(!e.isTrusted||e.metaKey||e.ctrlKey||e.altKey||(t&&(/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)||t.isContentEditable)))return;if(k==="ArrowLeft"||k==="ArrowRight"${own ? '||k==="Escape"' : ''})setTimeout(function(){if(!e.defaultPrevented)k==="Escape"?s(${JSON.stringify(KEY_ESCAPE_METHOD)}):s(${JSON.stringify(MADE_KEY_METHOD)},{key:k});},0);},true);` +
  (own
    ? `document.addEventListener("click",function(e){var l=e.composedPath().find(function(t){return t&&t.matches&&t.matches("a[href]");});if(l&&l.getAttribute("href").charAt(0)!=="#")e.preventDefault();},true);` +
      `var h,z=function(){var r=document.documentElement,v=Math.ceil(r.scrollHeight>r.clientHeight?r.scrollHeight:r.getBoundingClientRect().height);if(v===h)return;h=v;s("ui/notifications/size-changed",{height:v});};` +
      `if(window.ResizeObserver){var o=new ResizeObserver(z);o.observe(document.documentElement);document.addEventListener("DOMContentLoaded",function(){if(document.body)o.observe(document.body);z();});}window.addEventListener("load",z);`
    : '') +
  `})();</script>`

/** `html` with the fence as the first thing the parser meets, after its doctype so the page keeps its own mode. */
export function fencePage(html: string, own: boolean): string {
  const head = /^\uFEFF?\s*<!doctype[^>]*>/i.exec(html)?.[0] ?? ''
  return `${head}<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${MADE_POLICY}">${script(own)}${html.slice(head.length)}`
}

export interface Scrubbers {
  /** Words he reads. */
  words(text: string): string
  /** What runs, or names what runs. */
  code(text: string, mark?: string): string
}

/** What a page may bring in from beside it: a kept file's bytes by its path in the folder, or null. */
export type Beside = (path: string) => Buffer | null

const MIME: Record<string, string> = {
  css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  avif: 'image/avif', bmp: 'image/bmp', ico: 'image/x-icon', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', mp4: 'video/mp4', webm: 'video/webm', txt: 'text/plain', csv: 'text/csv'
}
/** A page past this is drawn without the rest of what it names. */
const INLINE_MOST = 40 * 1024 * 1024
const DEPTH = 4

/** A run of base64 is a picture or a font, never words: a name found in it would be chance, and putting it out would break it. */
const DATA = /[A-Za-z0-9+/=]{200,}/g
const HELD = /\u0001(\d+)\u0001/g
const REF = /^(?!data:|blob:|https?:|\/\/|#)([^"'`<>\s?#]{1,400}\.([a-z0-9]{1,5}))(?:[?#].*)?$/i

class Page {
  private readonly held: string[] = []
  private bytes = 0
  constructor(
    private readonly scrub: Scrubbers,
    private readonly beside: Beside,
    /** Absolute paths that name the folder itself (where the attempt ran). */
    private readonly folder: string | null
  ) {}

  hold(text: string): string {
    this.held.push(text)
    return `\u0001${this.held.length - 1}\u0001`
  }
  holdData = (text: string): string => text.replace(HELD, '').replace(DATA, (run) => this.hold(run))
  free(text: string): string {
    let out = text
    // A held piece may hold others: each pass frees one layer.
    for (let i = 0; i < DEPTH + 2 && out.includes('\u0001'); i++) out = out.replace(HELD, (_, n: string) => this.held[Number(n)] ?? '')
    return out
  }

  /** A reference as a data address, held; null when it names no kept file. */
  private brought(ref: string, from: string, depth: number): string | null {
    let name = ref.trim()
    if (this.folder && name.replace(/^file:\/\//, '').startsWith(`${this.folder}/`)) name = `/${name.replace(/^file:\/\//, '').slice(this.folder.length + 1)}`
    const [, path, ext] = REF.exec(name) ?? []
    const mime = ext && MIME[ext.toLowerCase()]
    if (!path || !mime || depth > DEPTH) return null
    let decoded = path
    try {
      decoded = decodeURIComponent(path)
    } catch {
      // As written.
    }
    const at = posix.normalize(decoded.startsWith('/') ? decoded.slice(1) : posix.join(posix.dirname(from), decoded))
    if (at.startsWith('..')) return null
    const bytes = this.beside(at)
    if (!bytes || this.bytes + bytes.length > INLINE_MOST) return null
    this.bytes += bytes.length
    const text = mime === 'text/css' || mime === 'text/javascript' ? this.free(this.code(this.holdData(bytes.toString('utf8')), at, depth + 1)) : mime === 'image/svg+xml' ? this.free(this.markup(this.holdData(bytes.toString('utf8')), at, depth + 1)) : null
    return this.hold(`data:${mime};base64,${(text === null ? bytes : Buffer.from(text)).toString('base64')}`)
  }

  /** A script or a stylesheet: each quoted name of a kept file, and each `url()`, goes in as data; then the names go. */
  code(text: string, from: string, depth = 0): string {
    const inlined = text
      .replace(/url\(\s*([^"'()\s]{1,400})\s*\)/gi, (was, ref: string) => this.quote(was, 'url(', ref, ')', from, depth))
      .replace(/(["'`])([^"'`\n\\]{1,400}\.[a-z0-9]{1,5}(?:[?#][^"'`\n]{0,400})?)\1/gi, (was, q: string, ref: string) => this.quote(was, q, ref, q, from, depth))
    return this.scrub.code(inlined)
  }
  private quote(was: string, open: string, ref: string, close: string, from: string, depth: number): string {
    const data = this.brought(ref, from, depth)
    return data === null ? was : `${open}${data}${close}`
  }

  private tag(text: string, from: string, depth: number): string {
    // A link to another page is a link, never a page brought in.
    const inlined = /^<a\b/i.test(text) ? text : text.replace(/(=\s*)(["'])([^"']{1,400})\2/g, (was, eq: string, q: string, ref: string) => this.quote(was, `${eq}${q}`, ref, q, from, depth))
    return this.scrub.code(
      inlined
        // The few parts of a tag he reads or hears.
        .replace(/(\s(?:title|alt|placeholder|aria-label|aria-description|content|label|value)\s*=\s*)(?:"([^"]*)"|'([^']*)')/gi, (_, name: string, a?: string, b?: string) => `${name}${a !== undefined ? `"${this.scrub.words(a)}"` : `'${this.scrub.words(b ?? '')}'`}`)
        .replace(/(\sstyle\s*=\s*)(?:"([^"]*)"|'([^']*)')/gi, (_, name: string, a?: string, b?: string) => `${name}${a !== undefined ? `"${this.code(a, from, depth)}"` : `'${this.code(b ?? '', from, depth)}'`}`)
    )
  }

  /** One pass, never back: a page of any shape costs its length (it is a model's own text, up to 20 MB of it). */
  markup(text: string, from: string, depth = 0): string {
    const out: string[] = []
    let at = 0
    while (at < text.length) {
      const next = text.indexOf('<', at)
      if (next !== at) {
        out.push(this.scrub.words(text.slice(at, next < 0 ? undefined : next)))
        if (next < 0) break
        at = next
      }
      if (text.startsWith('<!--', at)) {
        // A comment is never seen, and is where a tool signs its work.
        const end = text.indexOf('-->', at + 4)
        if (end < 0) break
        at = end + 3
        continue
      }
      if (!/[a-z/!?]/i.test(text.charAt(at + 1))) {
        out.push('<')
        at++
        continue
      }
      const end = tagEnd(text, at)
      const tag = text.slice(at, end)
      out.push(this.tag(tag, from, depth))
      at = end
      const raw = /^<(script|style)\b/i.exec(tag)?.[1]
      if (!raw) continue
      const close = new RegExp(`</${raw}`, 'gi')
      close.lastIndex = at
      const stop = close.exec(text)?.index ?? text.length
      out.push(this.code(text.slice(at, stop), from, depth))
      at = stop
    }
    return out.join('')
  }
}

/** Just past a tag's `>`, one inside a quoted value left out; the text's end when it never closes. */
function tagEnd(text: string, from: number): number {
  let quote = ''
  for (let i = from + 1; i < text.length; i++) {
    const c = text[i]!
    if (quote) {
      if (c === quote) quote = ''
    } else if (c === '>') return i + 1
    // A quote opens a value only after its `=`: a stray one in a closing tag is no value.
    else if ((c === '"' || c === "'") && /=\s*$/.test(text.slice(Math.max(from, i - 8), i))) quote = c
  }
  return text.length
}

/** A page ready for the frame. `path`: a file's own path in the folder; a page its thread showed has none and brings in nothing. */
export function drawPage(html: string, o: { scrub: Scrubbers; path?: string; beside?: Beside; folder?: string | null }): string {
  const page = new Page(o.scrub, o.beside ?? (() => null), o.folder ?? null)
  return fencePage(page.free(page.markup(page.holdData(html), o.path ?? '')), !html.includes(KEY_ESCAPE_METHOD))
}

/** A drawing (SVG) as a picture: its words scrubbed. It is shown by an `<img>`, where nothing in it runs. */
export function drawSvg(svg: string, scrub: Scrubbers): string {
  const page = new Page(scrub, () => null, null)
  return page.free(page.markup(page.holdData(svg), ''))
}
