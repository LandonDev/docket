import { MASKED_VALUE } from '../server/browser/mask'

/**
 * A secret Docket typed never reaches a thread (plan r7-browser §5 "Scrub"). Every text a browser or keys tool answers
 * passes through `scrub` first: each known value is dotted out as itself and in every form a page or a log is likely to
 * carry it: JSON-escaped, URL-encoded (both ways a form posts a space), base64 (standard and URL-safe, at each of the
 * three byte offsets it can start at inside a longer run, so a value inside an encoded header is found too) and hex.
 *
 * The values are kept per thread (a subagent shares its root's), in this process's memory only, never on disk, and
 * each thread keeps at most `KEPT_PER_THREAD` of them for `KEPT_MS`; every thread's answers are scrubbed of all of them.
 */

const KEPT_PER_THREAD = 32
/** As long as a jar is likely to echo a value: an hour, as a For an hour grant lasts. */
const KEPT_MS = 60 * 60_000
/** A form shorter than this is matched as a whole word only, so a short value does not dot out unrelated text. */
const SHORT = 4
/** An encoded form shorter than this is too likely to occur by chance inside other base64 or hex. */
const ENCODED_MIN = 8

const b64 = (bytes: Buffer): string => bytes.toString('base64')
const urlSafe = (s: string): string => s.replace(/\+/g, '-').replace(/\//g, '_')

/** The base64 text of `value` as it appears at each of the three byte offsets inside a longer encoded run. */
function base64Forms(value: string): string[] {
  const raw = Buffer.from(value, 'utf8')
  const out: string[] = [b64(raw).replace(/=+$/, '')]
  for (let k = 0; k < 3; k++) {
    const shifted = Buffer.concat([Buffer.alloc(k), raw])
    const text = b64(shifted)
    // the characters that hold bits of the prefix, or of whatever follows the value, are not the value's alone
    const from = Math.ceil((k * 8) / 6)
    const to = Math.floor((shifted.length * 8) / 6)
    if (to - from >= ENCODED_MIN) out.push(text.slice(from, to))
  }
  return out.flatMap((s) => [s, urlSafe(s)])
}

/** Every form of one value to look for, longest first. */
export function secretForms(value: string): string[] {
  if (!value) return []
  const uri = encodeURIComponent(value)
  // a form's own encoding (application/x-www-form-urlencoded writes ! ' ( ) ~ as %21 %27 %28 %29 %7E, a space as +)
  const form = new URLSearchParams({ v: value }).toString().slice(2)
  const json = JSON.stringify(value).slice(1, -1)
  const html = value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
  const once = [uri, uri.replace(/%20/g, '+'), form, form.replace(/\+/g, '%20'), encodeURI(value)]
  // and each encoded once more (an address carried inside another address)
  const forms = new Set<string>([value, json, html, ...once, ...once.map((f) => encodeURIComponent(f))])
  const hex = Buffer.from(value, 'utf8').toString('hex')
  for (const f of [...base64Forms(value), hex, hex.toUpperCase()]) if (f.length >= ENCODED_MIN) forms.add(f)
  return [...forms].sort((a, b) => b.length - a.length)
}

const literal = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** A value at least this long also has every run of `SLICE` of its characters dotted out, wherever it shows. */
const SLICED = 8
const SLICE = 6

/**
 * Every run of the text made of overlapping `SLICE`-character pieces of a long value, dotted out: the value less a
 * character or two (a field read back after a Backspace, the other end after a Delete) is not one of its forms, but
 * it is made of its pieces. Case-blind; it dots more than it must, never less.
 */
function dotSlices(text: string, values: readonly string[]): string {
  const pieces = new Set<string>()
  for (const v of values) {
    if (v.length < SLICED) continue
    const low = v.toLowerCase()
    for (let i = 0; i + SLICE <= low.length; i++) pieces.add(low.slice(i, i + SLICE))
  }
  if (!pieces.size || text.length < SLICE) return text
  const low = text.toLowerCase()
  const marked = new Uint8Array(text.length)
  let any = false
  for (let i = 0; i + SLICE <= low.length; i++) {
    if (!pieces.has(low.slice(i, i + SLICE))) continue
    marked.fill(1, i, i + SLICE)
    any = true
  }
  if (!any) return text
  let out = ''
  for (let i = 0; i < text.length; ) {
    if (!marked[i]) {
      out += text[i++]
      continue
    }
    while (i < text.length && marked[i]) i++
    out += MASKED_VALUE
  }
  return out
}

/** The text with every form of every value dotted out, and any long piece of one. */
export function scrub(text: string, values: readonly string[]): string {
  const forms = [...new Set(values.flatMap(secretForms))].sort((a, b) => b.length - a.length)
  if (!forms.length || !text) return text
  const pattern = forms.map((f) => (f.length < SHORT ? `(?<![\\p{L}\\p{N}_])${literal(f)}(?![\\p{L}\\p{N}_])` : literal(f))).join('|')
  return dotSlices(text.replace(new RegExp(pattern, 'giu'), MASKED_VALUE), values)
}

/** The values Docket typed for each thread: what `scrub` takes out of everything that thread is told. */
export class SecretBook {
  private readonly kept = new Map<string, { value: string; until: number }[]>()

  constructor(private readonly now: () => number = Date.now) {}

  /** Keep values typed for a thread, before they are typed. */
  keep(threadId: string, values: readonly string[]): void {
    const t = this.now()
    const had = (this.kept.get(threadId) ?? []).filter((k) => k.until > t && !values.includes(k.value))
    const next = [...values.filter(Boolean).map((value) => ({ value, until: t + KEPT_MS })), ...had].slice(0, KEPT_PER_THREAD)
    this.kept.set(threadId, next)
  }

  of(threadId: string): string[] {
    const t = this.now()
    return (this.kept.get(threadId) ?? []).filter((k) => k.until > t).map((k) => k.value)
  }

  /** Every value kept on this computer, for any thread: another thread of the workspace may open the same site. */
  all(): string[] {
    return [...new Set([...this.kept.keys()].flatMap((id) => this.of(id)))]
  }

  /**
   * The text as `threadId` may be told it: scrubbed of every value typed on this computer, not its own alone, since a
   * thread of the same workspace's jar may read the site another thread signed in to. Over-dotting costs nothing.
   */
  scrub(_threadId: string, text: string): string {
    const values = this.all()
    return values.length ? scrub(text, values) : text
  }
}
