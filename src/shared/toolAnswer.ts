/**
 * What the model is shown of a tool's answer (docs/agents/work.md "What the model is shown of an answer").
 *
 * An MCP result can carry words (`content`) and data (`structuredContent`), and no two harnesses show both: Claude Code
 * and Codex show the data alone (Codex drops the pictures too), Muse Code and Antigravity the words alone. So a
 * thread's harness is given words alone, and the words say everything: what the data holds and the words do not goes
 * after them as one line of JSON. The data stays with the app's own callers.
 */

/** A tool's answer as either wire has it: Work's `WorkToolResult`, an add-on's `AddonCallResult`. */
interface ToolAnswer {
  content: readonly unknown[]
  structuredContent?: unknown
}

/** Past this many values the data is not looked for in the words, value by value: it goes whole. */
const VALUES_MOST = 5_000

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

const textsOf = (content: readonly unknown[]): string[] =>
  content.flatMap((p) => (isRecord(p) && p.type === 'text' && typeof p.text === 'string' ? [p.text] : []))

/** The answer's texts that are JSON themselves, read. */
const jsonOf = (texts: readonly string[]): unknown[] =>
  texts.flatMap((t) => {
    if (!/^\s*[[{]/.test(t)) return []
    try {
      return [JSON.parse(t) as unknown]
    } catch {
      return []
    }
  })

/** The same value as JSON, whatever the order of its keys. */
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((v, i) => same(v, b[i]))
  if (!isRecord(a) || !isRecord(b)) return false
  const keys = Object.keys(a).filter((k) => a[k] !== undefined)
  return keys.length === Object.keys(b).filter((k) => b[k] !== undefined).length && keys.every((k) => same(a[k], b[k]))
}

const WORD = /[\p{L}\p{N}_]/u
/** Whether the words hold `part` whole: "s1" is not in "s12", nor 3 in "3.5". */
function holds(words: string, part: string): boolean {
  const number = /^-?\d/.test(part)
  for (let at = words.indexOf(part); at !== -1; at = words.indexOf(part, at + 1)) {
    const end = at + part.length
    if (WORD.test(part[0]!) && at > 0 && WORD.test(words[at - 1]!)) continue
    if (WORD.test(part.at(-1)!) && end < words.length && WORD.test(words[end]!)) continue
    if (number && (/\d\.$/.test(words.slice(Math.max(0, at - 2), at)) || /^\.\d/.test(words.slice(end, end + 2)))) continue
    return true
  }
  return false
}

/** Whether the words say every value of `value`. A yes or no is never found in words, so it is never taken as said. */
function saysAll(words: string, value: unknown, left: { n: number }): boolean {
  if (value === undefined || value === null || value === '') return true
  if (--left.n < 0) return false
  if (typeof value === 'string') return holds(words, value) || holds(words, JSON.stringify(value).slice(1, -1))
  if (typeof value === 'number') return holds(words, String(value))
  if (typeof value === 'object') return Object.values(value).every((v) => saysAll(words, v, left))
  return false
}

/** What an answer's data holds that its words do not, by top-level key; undefined when they say it all. */
export function unsaid(answer: ToolAnswer): unknown {
  const data = answer.structuredContent
  if (data === undefined || data === null) return undefined
  const texts = textsOf(answer.content)
  const words = texts.join('\n')
  if (!words.trim()) return isRecord(data) && !Object.keys(data).length ? undefined : data
  const told = jsonOf(texts)
  if (told.some((t) => same(t, data))) return undefined
  const left = { n: VALUES_MOST }
  if (!isRecord(data)) return saysAll(words, data, left) ? undefined : data
  const missing = Object.entries(data).filter(([key, value]) => !told.some((t) => same(t, value) || (isRecord(t) && same(t[key], value))) && !saysAll(words, value, left))
  return missing.length ? Object.fromEntries(missing) : undefined
}

/** The answer with its words saying everything its data does. The data is still on it, for the app's own callers. */
export function inWords<A extends ToolAnswer>(answer: A): A {
  const more = unsaid(answer)
  if (more === undefined) return answer
  const line = { type: 'text' as const, text: JSON.stringify(more) }
  // An answer of nothing but data had an empty text: the data takes its place.
  return { ...answer, content: [...answer.content.filter((p) => !(isRecord(p) && p.type === 'text' && p.text === '')), line] }
}

/** The answer as a harness is given it: words that say everything, and no data beside them to be shown in their place. */
export function forModel<A extends ToolAnswer>(answer: A): Omit<A, 'structuredContent'> {
  const { structuredContent: _data, ...shown } = inWords(answer)
  return shown
}
