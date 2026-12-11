import { MODE_RUNGS, REASONING_LEVELS } from './catalog'

/**
 * Efforts another build of the app wrote, read by this one. The effort
 * words are one enum on every wire and in every saved set, so a rung a
 * newer build knows (`persistent` was the first) made an older one refuse
 * the whole frame or drop the whole record. A word this build does not
 * know is read as no word: the field is left out and the schema's own
 * default stands (a thread's effort, a rule's `medium`, a ladder without
 * the rung). Called before the schema reads a value that came from
 * another host or from disk; never on what an agent's tool call names,
 * which is refused in words.
 */

const KNOWN: ReadonlySet<string> = new Set(REASONING_LEVELS)
/** Fields that hold one effort word. `implementReasoning` may also be '' (the plan's own). */
const WORD_KEYS: ReadonlySet<string> = new Set(['reasoning', 'defaultReasoning', 'minReasoning', 'maxReasoning', 'implementReasoning'])

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** One level of a record: effort words this build lacks are left out, and a ladder (`reasoning` as a list) keeps its known rungs. */
export function softEffortFields<T>(value: T): T {
  if (!isRecord(value)) return value
  let out: Record<string, unknown> | null = null
  for (const key of WORD_KEYS) {
    const v = value[key]
    if (typeof v === 'string' && v !== '' && !KNOWN.has(v)) {
      out ??= { ...value }
      delete out[key]
    } else if (key === 'reasoning' && Array.isArray(v) && v.some((r) => typeof r !== 'string' || !KNOWN.has(r))) {
      out ??= { ...value }
      out[key] = v.filter((r) => typeof r === 'string' && KNOWN.has(r))
    }
  }
  return (out ?? value) as T
}

/** The same through a whole saved set or catalog (rules, defaults, a provider's models): `depth` levels down, which is all they have. */
export function softEfforts<T>(value: T, depth = 4): T {
  if (Array.isArray(value)) {
    if (depth <= 0) return value
    let changed = false
    const next = value.map((v) => {
      const s = softEfforts(v, depth - 1)
      if (s !== v) changed = true
      return s
    })
    return (changed ? next : value) as T
  }
  if (!isRecord(value)) return value
  let out = softEffortFields(value) as Record<string, unknown>
  if (depth <= 0) return out as T
  for (const [key, v] of Object.entries(out)) {
    if (typeof v !== 'object' || v === null || (key === 'reasoning' && Array.isArray(v))) continue
    const s = softEfforts(v, depth - 1)
    if (s !== v) {
      if (out === value) out = { ...out }
      out[key] = s
    }
  }
  return out as T
}

/** A request frame as it came off a socket: its params' own effort word alone (a frame may carry megabytes below that). */
export function softRequest(raw: unknown): unknown {
  if (!isRecord(raw) || !isRecord(raw.params)) return raw
  const params = softEffortFields(raw.params)
  return params === raw.params ? raw : { ...raw, params }
}

const MODES: ReadonlySet<string> = MODE_RUNGS

/**
 * What this host sends a computer of his that does not know the mode rungs (no `effort.persistent` in its
 * hello, capabilities.ts): a saved set or a catalog with them left out, so the older build reads the rest
 * instead of refusing the whole. A ladder loses the rung; a field that names it is left out.
 */
export function withoutModes<T>(value: T, depth = 4): T {
  if (Array.isArray(value)) {
    if (depth <= 0) return value
    let changed = false
    const next = value.map((v) => {
      const s = withoutModes(v, depth - 1)
      if (s !== v) changed = true
      return s
    })
    return (changed ? next : value) as T
  }
  if (!isRecord(value)) return value
  let out: Record<string, unknown> = value
  const own = (): Record<string, unknown> => (out === value ? (out = { ...value }) : out)
  for (const [key, v] of Object.entries(value)) {
    if (WORD_KEYS.has(key) && typeof v === 'string' && MODES.has(v)) delete own()[key]
    else if (key === 'reasoning' && Array.isArray(v)) {
      if (v.some((r) => MODES.has(r as string))) own()[key] = v.filter((r) => !MODES.has(r as string))
    } else if (depth > 0 && typeof v === 'object' && v !== null) {
      const s = withoutModes(v, depth - 1)
      if (s !== v) own()[key] = s
    }
  }
  return out as T
}
