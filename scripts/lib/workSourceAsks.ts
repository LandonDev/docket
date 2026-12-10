import type { z } from 'zod'
import { ClientRequestSchema, type ClientRequest } from '../../src/shared/contract'
import { isWorkMethod } from '../../src/shared/work/wire'
import { ASK_PARAMS } from '../../src/shared/work/asks'

/**
 * The Work verbs that can name a file, read off the contract (docs/agents/remote-access.md "His own desktop's Work
 * verbs"): every request whose params allow an object with `at: 'file'` and a `path`, or a Microsoft file's `ref`,
 * at any depth, with one request a place built for it. remote/ownWindow.test.ts and scripts/e2e-remote-fence.ts run
 * them through the listener's fence, so a verb added tomorrow is held to the rule without a list kept by hand.
 */
type Def = { type: string; [k: string]: unknown }
const defOf = (s: unknown): Def => (s as { _zod: { def: Def } })._zod.def
/** Whether an object schema is a file source: `at` may be 'file' (with a `path`) or 'microsoft' (with a `ref`). */
const fileShape = (shape: Record<string, unknown>): 'file' | 'microsoft' | null => {
  const at = shape.at ? defOf(shape.at) : null
  const values = at?.type === 'literal' ? (at.values as unknown[]) : []
  if (values.includes('file') && 'path' in shape) return 'file'
  if (values.includes('microsoft') && 'ref' in shape) return 'microsoft'
  return null
}
/** The key path from params to each file source a schema allows (an array's place is `[]`). */
function sourcePlaces(schema: unknown, at: (string | [])[] = [], seen = new Set<unknown>()): { at: (string | [])[]; kind: 'file' | 'microsoft' }[] {
  if (seen.has(schema)) return []
  seen.add(schema)
  const d = defOf(schema)
  const deeper = (s: unknown, step?: string | []): ReturnType<typeof sourcePlaces> => sourcePlaces(s, step === undefined ? at : [...at, step], seen)
  switch (d.type) {
    case 'object': {
      const shape = d.shape as Record<string, unknown>
      const kind = fileShape(shape)
      const here = kind ? [{ at, kind }] : []
      return [...here, ...Object.entries(shape).flatMap(([k, v]) => deeper(v, k))]
    }
    case 'optional': case 'nullable': case 'default': case 'readonly': case 'catch': case 'nonoptional': case 'prefault':
      return deeper(d.innerType)
    case 'array': return deeper(d.element, [])
    case 'union': return (d.options as unknown[]).flatMap((o) => deeper(o))
    case 'intersection': return [...deeper(d.left), ...deeper(d.right)]
    case 'record': return deeper(d.valueType, 'k')
    case 'tuple': return (d.items as unknown[]).flatMap((o) => deeper(o, []))
    case 'lazy': return deeper((d.getter as () => unknown)())
    case 'pipe': return [...deeper(d.in), ...deeper(d.out)]
    default: return []
  }
}
/** Params with one source at a place the schema allows it. */
function placed(place: (string | [])[], source: object): unknown {
  return place.reduceRight<unknown>((inner, step) => (Array.isArray(step) ? [inner] : { [step]: inner }), source)
}
const sourceOf = (kind: 'file' | 'microsoft', host: string, path: string): object =>
  kind === 'file' ? { at: 'file', host, path } : { at: 'microsoft', host, app: 'excel', name: 'Budget.xlsx', ref: { kind: 'path', path } }

/** Every Work verb whose params can carry a file, and where. */
export const WORK_SOURCE_VERBS = (ClientRequestSchema.options as z.ZodTypeAny[])
  .map((option) => ({ method: (option as z.ZodObject<{ method: z.ZodLiteral<string> }>).shape.method.value, params: (option as z.ZodObject<{ params: z.ZodTypeAny }>).shape.params }))
  .filter(({ method }) => isWorkMethod(method) && !method.startsWith('app.'))
  .map(({ method, params }) => ({ method, places: params ? sourcePlaces(params) : [] }))
  .filter(({ places }) => places.length > 0)
/** One request a place for every such verb, its file named `{at: 'file', host, path}` (or a Microsoft file's path) there. */
export const workSourceAsks = (path: string, host: string): { method: string; req: ClientRequest }[] =>
  WORK_SOURCE_VERBS.flatMap(({ method, places }) => places.map((p) => ({ method, req: { id: '1', method, params: placed(p.at, sourceOf(p.kind, host, path)) } as unknown as ClientRequest })))

/** Swaps every file source in a value for one of `host` and `path`, keeping its shape; whether any was there. */
function swapSources(value: unknown, host: string, path: string): boolean {
  if (!value || typeof value !== 'object') return false
  let any = false
  const o = value as Record<string, any>
  if (o.at === 'file' && typeof o.path === 'string') (o.host = host), (o.path = path), (any = true)
  if (o.at === 'microsoft' && o.ref?.kind === 'path') (o.host = host), (o.ref.path = path), (any = true)
  for (const v of Object.values(o)) any = swapSources(v, host, path) || any
  return any
}

/** A copy of `params` with the source set at `place`, keeping what the params already hold around it. */
function setAt(params: unknown, place: (string | [])[], source: object): unknown {
  if (!place.length) return source
  const [step, ...rest] = place
  if (Array.isArray(step)) return [setAt(Array.isArray(params) ? params[0] : undefined, rest, source)]
  const o = params && typeof params === 'object' && !Array.isArray(params) ? { ...(params as object) } : {}
  return { ...o, [step]: setAt((o as Record<string, unknown>)[step], rest, source) }
}

/**
 * `workSourceAsks` as the wire takes them: the listener reads a request's schema before its fence, so each verb's
 * request is built on its sample params (shared/work/asks.ts `ASK_PARAMS`) with the file put where the schema allows
 * one, and kept only when the contract accepts it. `unbuilt` names the verbs no such request could be made for.
 */
export function workSourceWireAsks(path: string, host: string): { asks: { method: string; req: ClientRequest }[]; unbuilt: string[] } {
  const asks: { method: string; req: ClientRequest }[] = []
  const unbuilt: string[] = []
  const valid = (method: string, params: unknown): ClientRequest | null => {
    const req = { id: '1', method, params }
    // Two returns, not a ?: whose union of the whole request type tsc will not spell out.
    if (!ClientRequestSchema.safeParse(req).success) return null
    return req as unknown as ClientRequest
  }
  for (const { method, places } of WORK_SOURCE_VERBS) {
    const sample = (ASK_PARAMS as Record<string, unknown>)[method]
    const tries: unknown[] = []
    if (sample !== undefined) {
      const swapped = structuredClone(sample)
      if (swapSources(swapped, host, path)) tries.push(swapped)
    }
    for (const p of places) tries.push(setAt(sample === undefined ? {} : structuredClone(sample), p.at, sourceOf(p.kind, host, path)))
    const req = tries.map((params) => valid(method, params)).find((r) => r !== null)
    if (req) asks.push({ method, req })
    else unbuilt.push(method)
  }
  return { asks, unbuilt }
}
